import Combine
import CoreLocation
import Foundation
import Security

private struct ChallengeResponse: Decodable {
    let challengeId: String
    let challenge: String
    let mode: String
}

private struct TokenResponse: Decodable {
    let token: String
}

private struct APIError: Error, LocalizedError {
    let statusCode: Int?
    let message: String

    var errorDescription: String? { message }
}

@MainActor
final class StudentAppModel: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published var enrollmentNo: String {
        didSet { UserDefaults.standard.set(enrollmentNo, forKey: "student.enrollmentNo") }
    }
    @Published var apiBaseURL: String {
        didSet { UserDefaults.standard.set(apiBaseURL, forKey: "student.apiBaseURL") }
    }
    @Published private(set) var isAuthenticated = false
    @Published private(set) var isAuthenticating = false
    @Published private(set) var isOptedIn: Bool
    @Published private(set) var statusMessage: String?
    @Published private(set) var errorMessage: String?
    @Published private(set) var locationAuthorizationDescription = "Location permission not requested"

    var hasAlwaysLocationPermission: Bool {
        locationManager.authorizationStatus == .authorizedAlways
    }

    var locationActionTitle: String {
        if !isOptedIn { return "Enable" }
        return hasAlwaysLocationPermission ? "Disable" : "Continue setup"
    }

    var locationActionIsDestructive: Bool {
        isOptedIn && hasAlwaysLocationPermission
    }

    private let locationManager = CLLocationManager()
    private let keyStore = StudentDeviceKey()
    private let deviceId: String
    private var accessToken: String?
    private var attendanceRequestInProgress = false
    private var lastAttendanceAttempt: Date?

    override init() {
        enrollmentNo = UserDefaults.standard.string(forKey: "student.enrollmentNo") ?? ""
        apiBaseURL = UserDefaults.standard.string(forKey: "student.apiBaseURL")
            ?? "https://easy-attendence-frontend.vercel.app"
        isOptedIn = UserDefaults.standard.bool(forKey: "student.autoAttendanceEnabled")
        deviceId = (try? StudentSecureStore.readOrCreateDeviceId()) ?? UUID().uuidString.lowercased()
        accessToken = try? StudentSecureStore.read(account: "accessToken")
        isAuthenticated = accessToken != nil && !enrollmentNo.isEmpty
        if let savedAttempt = UserDefaults.standard.object(forKey: "student.lastAttendanceAttempt") as? Date {
            lastAttendanceAttempt = savedAttempt
        }
        super.init()

        locationManager.delegate = self
        updateAuthorizationDescription()
        if isOptedIn && isAuthenticated && locationManager.authorizationStatus == .authorizedAlways {
            startLocationUpdates()
        }
    }

    func authenticate() async {
        guard !isAuthenticating else { return }
        let enrollment = enrollmentNo.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !enrollment.isEmpty else {
            errorMessage = "Enter your enrollment number."
            return
        }

        errorMessage = nil
        statusMessage = nil
        isAuthenticating = true
        enrollmentNo = enrollment
        do {
            try await authenticateWithChallenge()
            statusMessage = "Your device is signed in."
            if isOptedIn {
                beginLocationPermissionFlow()
            }
        } catch {
            errorMessage = error.localizedDescription
        }
        isAuthenticating = false
    }

    func toggleAutoAttendance() {
        if isOptedIn {
            if hasAlwaysLocationPermission {
                disableAutoAttendance()
            } else {
                beginLocationPermissionFlow()
            }
            return
        }
        guard isAuthenticated else {
            errorMessage = "Sign in before enabling automatic attendance."
            return
        }
        isOptedIn = true
        UserDefaults.standard.set(true, forKey: "student.autoAttendanceEnabled")
        errorMessage = nil
        beginLocationPermissionFlow()
    }

    func disableAutoAttendance() {
        guard isOptedIn else { return }
        isOptedIn = false
        UserDefaults.standard.set(false, forKey: "student.autoAttendanceEnabled")
        locationManager.stopUpdatingLocation()
        locationManager.allowsBackgroundLocationUpdates = false
        statusMessage = "Automatic attendance is disabled. Location updates have stopped."
        errorMessage = nil
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        updateAuthorizationDescription()
        guard isOptedIn else { return }
        if manager.authorizationStatus == .authorizedAlways && isAuthenticated {
            startLocationUpdates()
            statusMessage = "Automatic attendance is enabled. Location is sent only when iOS delivers updates."
        } else if manager.authorizationStatus == .denied || manager.authorizationStatus == .restricted {
            errorMessage = "Always location permission is required. Change it in iOS Settings to enable automatic attendance."
        } else if manager.authorizationStatus == .authorizedWhenInUse {
            statusMessage = "Choose Always location access in the iOS permission prompt or Settings. Tracking has not started."
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard isOptedIn, isAuthenticated, manager.authorizationStatus == .authorizedAlways,
              let location = locations.last, location.horizontalAccuracy >= 0 else { return }
        Task { await submitAttendance(for: location) }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        errorMessage = "Location update failed: \(error.localizedDescription)"
    }

    private func beginLocationPermissionFlow() {
        switch locationManager.authorizationStatus {
        case .authorizedAlways:
            startLocationUpdates()
            statusMessage = "Automatic attendance is enabled."
        case .denied, .restricted:
            errorMessage = "Always location permission is required. Change it in iOS Settings to enable automatic attendance."
        case .authorizedWhenInUse, .notDetermined:
            locationManager.requestAlwaysAuthorization()
            statusMessage = "Automatic attendance is opted in, but tracking will not start until Always location permission is granted."
        @unknown default:
            errorMessage = "This iOS location permission state is not supported."
        }
    }

    private func startLocationUpdates() {
        guard isOptedIn, isAuthenticated,
              locationManager.authorizationStatus == .authorizedAlways else { return }
        locationManager.desiredAccuracy = kCLLocationAccuracyBest
        locationManager.distanceFilter = kCLDistanceFilterNone
        locationManager.activityType = .other
        locationManager.pausesLocationUpdatesAutomatically = false
        locationManager.allowsBackgroundLocationUpdates = true
        locationManager.showsBackgroundLocationIndicator = true
        locationManager.startUpdatingLocation()
    }

    private func updateAuthorizationDescription() {
        switch locationManager.authorizationStatus {
        case .notDetermined: locationAuthorizationDescription = "Location permission not requested"
        case .restricted: locationAuthorizationDescription = "Location permission restricted"
        case .denied: locationAuthorizationDescription = "Location permission denied"
        case .authorizedWhenInUse: locationAuthorizationDescription = "While Using the App (Always required)"
        case .authorizedAlways: locationAuthorizationDescription = "Always location access"
        @unknown default: locationAuthorizationDescription = "Unknown location permission"
        }
    }

    private func authenticateWithChallenge() async throws {
        let enrollment = enrollmentNo.trimmingCharacters(in: .whitespacesAndNewlines)
        let key = try keyStore.loadOrCreate()
        let challengeData = try await requestData(
            path: "/api/student-portal/mobile/login/challenge",
            body: ["enrollmentNo": enrollment, "deviceId": deviceId]
        )
        let challenge = try JSONDecoder().decode(ChallengeResponse.self, from: challengeData)
        let signature = try keyStore.sign(challenge.challenge, with: key)

        var body: [String: String] = [
            "challengeId": challenge.challengeId,
            "deviceId": deviceId,
            "signature": signature
        ]
        let path: String
        if challenge.mode.uppercased() == "REGISTER" {
            body["publicKey"] = try keyStore.encodedPublicKey(for: key)
            path = "/api/student-portal/mobile/register"
        } else if challenge.mode.uppercased() == "LOGIN" {
            path = "/api/student-portal/mobile/login"
        } else {
            throw APIError(statusCode: nil, message: "The server returned an unsupported sign-in mode.")
        }

        let tokenData = try await requestData(path: path, body: body)
        let token = try JSONDecoder().decode(TokenResponse.self, from: tokenData).token
        try StudentSecureStore.save(token, account: "accessToken")
        UserDefaults.standard.set(enrollment, forKey: "student.enrollmentNo")
        accessToken = token
        isAuthenticated = true
    }

    private func submitAttendance(for location: CLLocation) async {
        guard isOptedIn, !attendanceRequestInProgress else { return }
        let now = Date()
        if let previous = lastAttendanceAttempt, now.timeIntervalSince(previous) < 30 { return }

        attendanceRequestInProgress = true
        lastAttendanceAttempt = now
        UserDefaults.standard.set(now, forKey: "student.lastAttendanceAttempt")
        errorMessage = nil
        let body: [String: Any] = [
            "location": [
                "latitude": location.coordinate.latitude,
                "longitude": location.coordinate.longitude,
                "accuracy": location.horizontalAccuracy,
                "timestamp": location.timestamp.timeIntervalSince1970 * 1000
            ]
        ]

        do {
            guard var token = accessToken else {
                throw APIError(statusCode: 401, message: "Your sign-in has expired. Sign in again.")
            }
            var noRecords = false
            do {
                noRecords = try await postAttendance(body: body, token: token)
            } catch let apiError as APIError where apiError.statusCode == 401 {
                try await authenticateWithChallenge()
                guard let renewedToken = accessToken else {
                    throw APIError(statusCode: nil, message: "Could not renew your sign-in.")
                }
                token = renewedToken
                noRecords = try await postAttendance(body: body, token: token)
            }

            statusMessage = noRecords
                ? "Location checked. No new attendance was marked."
                : "Location checked. The server marks attendance only for active enrolled sessions inside their geofence."
        } catch {
            errorMessage = error.localizedDescription
        }
        attendanceRequestInProgress = false
    }

    private func postAttendance(body: [String: Any], token: String) async throws -> Bool {
        let data = try await requestData(
            path: "/api/student-portal/mobile/attendance/auto",
            body: body,
            token: token
        )
        if let response = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let records = response["records"] as? [Any] {
            return records.isEmpty
        }
        return false
    }

    private func requestData(path: String, body: Any, token: String? = nil) async throws -> Data {
        let base = apiBaseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let baseURL = URL(string: base),
              baseURL.scheme?.lowercased() == "https",
              var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw APIError(statusCode: nil, message: "Enter a valid HTTPS API base URL.")
        }
        components.path = components.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let prefix = components.path.isEmpty ? "" : "/" + components.path
        components.path = prefix + path
        guard let url = components.url else {
            throw APIError(statusCode: nil, message: "The API URL is invalid.")
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw APIError(statusCode: nil, message: "The server returned an invalid response.")
        }
        guard (200..<300).contains(httpResponse.statusCode) else {
            let payload = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let message = payload?["message"] as? String
                ?? payload?["error"] as? String
                ?? "The server returned HTTP \(httpResponse.statusCode)."
            throw APIError(statusCode: httpResponse.statusCode, message: message)
        }
        return data
    }
}

private enum StudentSecureStore {
    private static let service = "com.easyattend.student-ios"

    static func read(account: String) throws -> String? {
        var query = baseQuery(account: account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data,
              let value = String(data: data, encoding: .utf8) else {
            throw APIError(statusCode: nil, message: "Could not read the device's secure sign-in data.")
        }
        return value
    }

    static func save(_ value: String, account: String) throws {
        let data = Data(value.utf8)
        let query = baseQuery(account: account)
        let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var insert = query
            insert[kSecValueData as String] = data
            insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            let insertStatus = SecItemAdd(insert as CFDictionary, nil)
            guard insertStatus == errSecSuccess else {
                throw APIError(statusCode: nil, message: "Could not save secure sign-in data.")
            }
        } else if status != errSecSuccess {
            throw APIError(statusCode: nil, message: "Could not update secure sign-in data.")
        }
    }

    static func readOrCreateDeviceId() throws -> String {
        if let existing = try read(account: "deviceId") { return existing }
        let identifier = UUID().uuidString.lowercased()
        try save(identifier, account: "deviceId")
        return identifier
    }

    private static func baseQuery(account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
    }
}

private final class StudentDeviceKey {
    private let secureTag = Data("com.easyattend.student-ios.device-key.secure".utf8)
    private let softwareTag = Data("com.easyattend.student-ios.device-key.software".utf8)

    func loadOrCreate() throws -> SecKey {
        if let key = existingKey(tag: secureTag) ?? existingKey(tag: softwareTag) { return key }
        do {
            return try createKey(tag: secureTag, useSecureEnclave: true)
        } catch {
            return try createKey(tag: softwareTag, useSecureEnclave: false)
        }
    }

    func sign(_ challenge: String, with privateKey: SecKey) throws -> String {
        var error: Unmanaged<CFError>?
        guard let signature = SecKeyCreateSignature(
            privateKey,
            .ecdsaSignatureMessageX962SHA256,
            Data(challenge.utf8) as CFData,
            &error
        ) as Data? else {
            if let securityError = error?.takeRetainedValue() { throw securityError as Error }
            throw APIError(statusCode: nil, message: "Could not sign the server challenge.")
        }
        return signature.base64URLEncodedString()
    }

    func encodedPublicKey(for privateKey: SecKey) throws -> String {
        guard let publicKey = SecKeyCopyPublicKey(privateKey) else {
            throw APIError(statusCode: nil, message: "Could not read the device public key.")
        }
        var error: Unmanaged<CFError>?
        guard let rawKey = SecKeyCopyExternalRepresentation(publicKey, &error) as Data? else {
            if let securityError = error?.takeRetainedValue() { throw securityError as Error }
            throw APIError(statusCode: nil, message: "Could not export the device public key.")
        }
        let prefix = Data([
            0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce,
            0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d,
            0x03, 0x01, 0x07, 0x03, 0x42, 0x00
        ])
        guard rawKey.count == 65, rawKey.first == 0x04 else {
            throw APIError(statusCode: nil, message: "The device returned an invalid P-256 public key.")
        }
        return (prefix + rawKey).base64EncodedString()
    }

    private func existingKey(tag: Data) -> SecKey? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassKey,
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecAttrApplicationTag as String: tag,
            kSecReturnRef as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? SecKey
    }

    private func createKey(tag: Data, useSecureEnclave: Bool) throws -> SecKey {
        var accessError: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(
            kCFAllocatorDefault,
            kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            .privateKeyUsage,
            &accessError
        ) else {
            if let securityError = accessError?.takeRetainedValue() { throw securityError as Error }
            throw APIError(statusCode: nil, message: "Could not configure device key storage.")
        }
        var privateAttributes: [String: Any] = [
            kSecAttrIsPermanent as String: true,
            kSecAttrApplicationTag as String: tag,
            kSecAttrAccessControl as String: access
        ]
        var attributes: [String: Any] = [
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecAttrKeySizeInBits as String: 256,
            kSecPrivateKeyAttrs as String: privateAttributes
        ]
        if useSecureEnclave {
            attributes[kSecAttrTokenID as String] = kSecAttrTokenIDSecureEnclave
        } else {
            privateAttributes.removeValue(forKey: kSecAttrAccessControl as String)
            privateAttributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            attributes[kSecPrivateKeyAttrs as String] = privateAttributes
        }

        var error: Unmanaged<CFError>?
        guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
            if let securityError = error?.takeRetainedValue() { throw securityError as Error }
            throw APIError(statusCode: nil, message: "Could not create a persistent P-256 device key.")
        }
        return key
    }
}

private extension Data {
    func base64URLEncodedString() -> String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
