import { executePackageJob } from "./package-exchange-operations.js";
self.onmessage = async ({ data }) => {
  const heartbeat = setInterval(() => self.postMessage({ type: "progress" }), 1000);
  try {
    const result = await executePackageJob(data.operation, data.input);
    self.postMessage(
      { type: "complete", result },
      { transfer: result?.bytes instanceof Uint8Array ? [result.bytes.buffer] : [] }
    );
  } catch (error) {
    self.postMessage({ type: "error", message: error.message || String(error) });
  } finally {
    clearInterval(heartbeat);
  }
};
