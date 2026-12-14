import SwiftUI

@main
struct StudentAttendanceApp: App {
    @StateObject private var model = StudentAppModel()

    var body: some Scene {
        WindowGroup {
            StudentHomeView()
                .environmentObject(model)
        }
    }
}

private struct StudentHomeView: View {
    @EnvironmentObject private var model: StudentAppModel

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Student attendance")
                            .font(.largeTitle.bold())
                        Text("Sign in securely, then choose whether to enable automatic attendance.")
                            .foregroundStyle(.secondary)
                    }

                    GroupBox("Connection") {
                        VStack(alignment: .leading, spacing: 10) {
                            TextField("API base URL", text: $model.apiBaseURL)
                                .textInputAutocapitalization(.never)
                                .keyboardType(.URL)
                                .autocorrectionDisabled()
                                .textFieldStyle(.roundedBorder)
                            Text("Default: https://easy-attendence-frontend.vercel.app")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }

                    GroupBox("Student account") {
                        VStack(alignment: .leading, spacing: 12) {
                            if model.isAuthenticated {
                                Label("Signed in as \(model.enrollmentNo)", systemImage: "checkmark.circle.fill")
                                    .foregroundStyle(.green)
                            } else {
                                TextField("Enrollment number", text: $model.enrollmentNo)
                                    .textInputAutocapitalization(.characters)
                                    .autocorrectionDisabled()
                                    .textFieldStyle(.roundedBorder)
                                    .disabled(model.isAuthenticating)
                            }

                            Button {
                                Task { await model.authenticate() }
                            } label: {
                                HStack {
                                    if model.isAuthenticating {
                                        ProgressView().tint(.white)
                                    }
                                    Text(model.isAuthenticated ? "Refresh sign-in" : "Register / sign in")
                                }
                                .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.borderedProminent)
                            .disabled(model.isAuthenticating || model.enrollmentNo.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

                            Text("This device creates a persistent P-256 signing key. Its private key stays in Keychain (Secure Enclave is used when available).")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }

                    GroupBox("Automatic attendance") {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Optional: while enabled, this app sends your location to the attendance service when iOS delivers location updates. The server marks attendance only for active enrolled sessions inside their geofence.")
                                .font(.subheadline)
                            Text("Background location may continue when the app is not open. iOS may suspend or terminate apps; updates are not guaranteed, especially after you force-quit the app.")
                                .font(.subheadline.weight(.medium))

                            HStack {
                                Label(model.locationAuthorizationDescription, systemImage: "location")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                Spacer()
                                Button(model.locationActionTitle) {
                                    model.toggleAutoAttendance()
                                }
                                .buttonStyle(.borderedProminent)
                                .tint(model.locationActionIsDestructive ? .red : .blue)
                                .disabled(!model.isAuthenticated)
                            }
                            if model.isOptedIn && !model.hasAlwaysLocationPermission {
                                Button("Disable automatic attendance", role: .destructive) {
                                    model.disableAutoAttendance()
                                }
                                .font(.caption)
                            }
                        }
                    }

                    if let message = model.statusMessage {
                        Label(message, systemImage: "info.circle")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }

                    if let error = model.errorMessage {
                        Label(error, systemImage: "exclamationmark.triangle.fill")
                            .font(.subheadline)
                            .foregroundStyle(.red)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding()
            }
            .navigationTitle("Student")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}
