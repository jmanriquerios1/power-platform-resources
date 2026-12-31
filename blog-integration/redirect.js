import { broadcastResponseToMainFrame } from '@azure/msal-browser/redirect-bridge';

broadcastResponseToMainFrame().catch((error) => {
  document.getElementById('authStatus').textContent = 'No se pudo completar el inicio de sesión. Cierra esta ventana y vuelve a intentarlo.';
  console.error(error);
});
