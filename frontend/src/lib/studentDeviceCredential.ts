import { api } from '@/lib/api';

const DATABASE_NAME = 'smartattend-student-device';
const STORE_NAME = 'credentials';
const CREDENTIAL_KEY = 'registered-device';

export interface StudentDeviceCredential {
  deviceId: string;
  publicKey: string;
  privateKey: CryptoKey;
}

function openCredentialDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Unable to access this device credential.'));
  });
}

async function readCredential() {
  const database = await openCredentialDatabase();
  return new Promise<StudentDeviceCredential | null>((resolve, reject) => {
    const request = database
      .transaction(STORE_NAME, 'readonly')
      .objectStore(STORE_NAME)
      .get(CREDENTIAL_KEY);
    request.onsuccess = () => resolve((request.result as StudentDeviceCredential | undefined) || null);
    request.onerror = () => reject(request.error || new Error('Unable to read this device credential.'));
  }).finally(() => database.close());
}

async function saveCredential(credential: StudentDeviceCredential) {
  const database = await openCredentialDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(credential, CREDENTIAL_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Unable to save this device credential.'));
    transaction.onabort = () => reject(transaction.error || new Error('Unable to save this device credential.'));
  }).finally(() => database.close());
}

function encodeBase64(value: ArrayBuffer) {
  const bytes = new Uint8Array(value);
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function encodeBase64Url(value: ArrayBuffer) {
  return encodeBase64(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function getStudentDeviceCredential() {
  const existing = await readCredential();
  if (existing) return existing;

  const generated = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify']
  );
  const publicKey = encodeBase64(await crypto.subtle.exportKey('spki', generated.publicKey));

  const credential = {
    deviceId: crypto.randomUUID(),
    publicKey,
    privateKey: generated.privateKey,
  };
  await saveCredential(credential);
  return credential;
}

export async function signStudentLoginChallenge(credential: StudentDeviceCredential, challenge: string) {
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    credential.privateKey,
    new TextEncoder().encode(challenge)
  );
  return encodeBase64Url(signature);
}

export async function loginStudent(enrollmentNo: string, credential: StudentDeviceCredential) {
  const challengeResponse = await api.post<{
    challengeId: string;
    challenge: string;
    mode: 'LOGIN' | 'REGISTER';
  }>('/student-portal/login/challenge', {
    enrollmentNo,
    deviceId: credential.deviceId,
  });
  const signature = await signStudentLoginChallenge(credential, challengeResponse.data.challenge);
  if (challengeResponse.data.mode === 'LOGIN') {
    await api.post('/student-portal/login', {
      challengeId: challengeResponse.data.challengeId,
      deviceId: credential.deviceId,
      signature,
    });
    return;
  }
  await api.post('/student-portal/register', {
    challengeId: challengeResponse.data.challengeId,
    deviceId: credential.deviceId,
    publicKey: credential.publicKey,
    signature,
  });
}
