const DATABASE_NAME = 'sat-practice';
const DATABASE_VERSION = 1;
const STORE_NAME = 'attempts';

let databasePromise;

function openDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('This browser does not support local score history.'));
        return;
      }

      const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open local score history.'));
      request.onblocked = () => reject(new Error('Local score history is blocked by another open app tab.'));
    }).catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

export async function getAttempts() {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).getAll();
    let attempts = [];
    request.onsuccess = () => {
      attempts = request.result;
    };
    request.onerror = () => reject(request.error || new Error('Could not read local score history.'));
    transaction.oncomplete = () => {
      resolve(attempts.sort((a, b) => b.completedAt.localeCompare(a.completedAt)));
    };
    transaction.onerror = () => reject(transaction.error || new Error('Could not read local score history.'));
    transaction.onabort = () => reject(transaction.error || new Error('Reading local score history was cancelled.'));
  });
}

export async function saveAttempt(attempt) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(attempt);
    transaction.oncomplete = () => resolve(attempt);
    transaction.onerror = () => reject(transaction.error || new Error('Could not save this result on your device.'));
    transaction.onabort = () => reject(transaction.error || new Error('Saving this result was cancelled.'));
  });
}

export async function clearAttempts() {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).clear();
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Could not clear local score history.'));
    transaction.onabort = () => reject(transaction.error || new Error('Clearing local score history was cancelled.'));
  });
}
