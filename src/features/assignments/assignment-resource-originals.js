import * as engine from "../../vendor/package-exchange.mjs";
import { verifyResourceOriginals } from "../import-export/resource-originals.js";

export const RESOURCE_ORIGINALS = engine.RESOURCE_ORIGINALS_CAPABILITY;
const BASE64_PART = 4 * 1024 * 1024;

function splitOriginal({ bytesBase64, ...metadata }) {
  const byteParts = [];
  for (let offset = 0; offset < bytesBase64.length; offset += BASE64_PART)
    byteParts.push({ originalBase64: bytesBase64.slice(offset, offset + BASE64_PART) });
  return { ...metadata, byteParts };
}

// Split before entering the shared codec, which caps individual strings at
// 128 MiB. The shared parser validates part lengths, hashes, graph and scope.
function boundedResources(snapshot) {
  return {
    ...snapshot,
    resources: snapshot.resources.map((resource) =>
      resource.originalFiles?.length
        ? { ...resource, originalFiles: resource.originalFiles.map(splitOriginal) }
        : resource
    )
  };
}

export async function assignmentWithOriginals(input) {
  const resources = input.resources?.resources || [];
  for (const resource of resources) await verifyResourceOriginals(resource);
  if (!resources.some((resource) => resource.originalFiles?.length)) return engine.fromLoopcatV1(input);
  return engine.fromLoopcatV1({ ...input, resources: boundedResources(input.resources) });
}

// Keep the same bounded scalar representation for backup validation as for dispatch.
export const assignmentResourceDigest = (snapshot) => engine.digestJson(boundedResources(snapshot));
export const assignmentToLocal = engine.toLoopcatV1;
