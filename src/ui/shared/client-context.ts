import { createContext } from "@lit/context";
import type { Client } from "../services/client.ts";

export const clientContext = createContext<Client>(Symbol("playground-client"));
