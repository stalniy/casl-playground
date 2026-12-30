import { vi } from "vitest";

await vi.importActual("ses/compartment-shim.js");
vi.stubGlobal("harden", <T>(value: T) => value);
