import { readResponse } from "../services/client.ts";

export async function downloadResponse(response: Response) {
  if (!response.ok) await readResponse(response);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = "casl-playground.sql";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
