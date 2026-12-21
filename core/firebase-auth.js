import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';

const FIREBASE_CONFIG = {
  apiKey:            "AIzaSyCRz4dSLxb3QKz6zDEOzW__cF-JgaIrAhA",
  authDomain:        "chugan-yagan.firebaseapp.com",
  projectId:         "chugan-yagan",
  storageBucket:     "chugan-yagan.firebasestorage.app",
  messagingSenderId: "216270497081",
  appId:             "1:216270497081:web:fc30f466986fce2cc2b4e8",
  measurementId: "G-EEMRJWTJKZ"
};

export const firebaseApp = initializeApp(FIREBASE_CONFIG);
export const auth = getAuth(firebaseApp);
