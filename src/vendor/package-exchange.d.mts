/** Application-facing types for the provenance-pinned generated package engine. */
interface PackageEngine {
  id: string;
  validate(file: any): void | Promise<void>;
  export(file: any, states: Map<string, any>, project: any): Promise<{
    bytes: Uint8Array;
    extension: string;
    warnings: any[];
  }>;
}

export const CONTRACT_CAPABILITY: string;
export const SPELLING_CAPABILITY: string;
export const RESOURCE_ORIGINALS_CAPABILITY: string;
export const proEngine: PackageEngine;
export const loopcatEngine: PackageEngine;
export function parseAssignment(input: unknown): any;
export function parseReturn(input: unknown): any;
export function validateActivation(wire: any, capabilities: Set<string>, engines: Map<string, PackageEngine>): Promise<void>;
export function validateReturn(wire: any, returned: any): void;
export function fromLoopcatV1(input: any): Promise<any>;
export function toLoopcatV1(wire: any): Promise<any>;
export function returnFromLoopcatV1(returned: any, wire: any, legacy: any): Promise<any>;
export function returnToLoopcatV1(returned: any, wire: any, legacy: any): Promise<any>;
export function stateFromLoopcatView(row: any, baseline: any): any;
export function digestJson(value: any): string;
export function digestBytes(bytes: Uint8Array): string;
export function sourceDigest(file: any): string;
export function encodeTranslationArchive(input: any): Uint8Array;
export function decodeTranslationArchive(input: Uint8Array): any;
