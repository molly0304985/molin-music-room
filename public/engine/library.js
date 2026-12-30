import { validateScore } from './score.js';
const open = () => new Promise((resolve, reject) => { const r = indexedDB.open('stringhand-private', 1); r.onupgradeneeded = () => r.result.createObjectStore('scores', { keyPath: 'id' }); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
export async function saveScore(input) { const score = validateScore(input), db = await open(); try {
    await new Promise((resolve, reject) => { const tx = db.transaction('scores', 'readwrite'); tx.objectStore('scores').put(score); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
    return score;
}
finally {
    db.close();
} }
export async function listScores() { const db = await open(); try {
    return await new Promise((resolve, reject) => { const r = db.transaction('scores').objectStore('scores').getAll(); r.onsuccess = () => { try {
        resolve(r.result.map(validateScore));
    }
    catch (e) {
        reject(e);
    } }; r.onerror = () => reject(r.error); });
}
finally {
    db.close();
} }
export async function deleteScore(id) { const db = await open(); try {
    await new Promise((resolve, reject) => { const tx = db.transaction('scores', 'readwrite'); tx.objectStore('scores').delete(id); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
}
finally {
    db.close();
} }
