const { createProviderOperations } = require("./provider-operations.cjs");

/** Protected credential IPC shared by the desktop app and its isolated probe. */
function registerProviderCredentialIpc({ ipcMain, credentials, isAllowedRequest }) {
  const operations = createProviderOperations({ perform: credentials.perform });
  ipcMain.handle("loopcat:save-credential", (event, request) => {
    if (!isAllowedRequest(event)) throw new Error("Credential request rejected.");
    return credentials.save(request);
  });
  ipcMain.handle("loopcat:provider-operation", async (event, request) => {
    if (!isAllowedRequest(event)) throw new Error("Provider request rejected.");
    try {
      return await operations.perform(event.sender, request);
    } catch (error) {
      // IPC rejects strip error types and may log them; return the sanitized outcome.
      return { error: { name: error.name, message: error.message } };
    }
  });
  ipcMain.handle("loopcat:cancel-provider-operation", (event, request) => {
    if (!isAllowedRequest(event)) throw new Error("Provider cancellation rejected.");
    return { canceled: operations.cancel(event.sender, request?.requestId) };
  });
  return operations;
}

module.exports = { registerProviderCredentialIpc };
