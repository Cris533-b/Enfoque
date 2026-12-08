# Enfoque

Agenda de tardes que se acomoda sola. Datos en Firebase Realtime Database y avisos push con una función programada de Netlify, igual que Royal Delivery.

- `index.html`: la app.
- `firebase-config.js`: configuración pública de tu proyecto de Firebase.
- `sw.js`, `manifest.webmanifest`, `icons/`: para instalarla y recibir avisos.
- `netlify/functions/avisos.js`: cada 5 minutos en la tarde revisa tu agenda y manda los avisos.
- `netlify/functions/probar.js`: el botón "Probar aviso".

Variables de entorno en Netlify: `FIREBASE_DB_URL`, `FIREBASE_SECRET`, `VAPID_PRIVATE_KEY`.
