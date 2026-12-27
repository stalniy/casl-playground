import { createContext } from "@lit/context";
import type { Client } from "../services/client";

export const clientContext = createContext<Client>(Symbol("playground-client"));
