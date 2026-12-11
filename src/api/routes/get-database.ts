import type { UseSession } from "../session";
import type { Api } from "../context";

export function registerGetDatabase(app: Api, use: UseSession) {
  app.get("/database", async (c) => {
    const bytes = await use(c, ({ exportSnapshot }) => exportSnapshot());
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": "application/vnd.sqlite3",
        "content-disposition": `attachment; filename="casl-${c.get("scenario").id}.sqlite"`,
      },
    });
  });
}
