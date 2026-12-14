import { createContext } from "@lit/context";
import type { Client } from "../../app/client";

export const clientContext = createContext<Client>(Symbol("playground-client"));
