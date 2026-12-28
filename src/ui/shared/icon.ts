import { html } from "lit";

const iconPaths = {
  layout: "M3 5h18v14H3Zm0 4h18M9 9v10",
  feedback: "M21 5v10a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2ZM10 7.5a2 2 0 1 1 3.2 1.6c-.7.5-1.2.9-1.2 1.9m0 2.5h.01",
  folder: "M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
  projects: "M4 5h16M4 12h16M4 19h16",
  plus: "M12 5v14M5 12h14",
  chevronRight: "m9 6 6 6-6 6",
  eye: "M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Zm12.5 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z",
  edit: "m14 6 4 4M4 20l4-.8L20 7a2.8 2.8 0 0 0-4-4L4.8 15.8Z",
  delete: "M3 6h18M9 6V3h6v3m4 0-1 14H6L5 6m5 4v6m4-6v6",
  members: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm4-3.9a4 4 0 0 1 0 7.8",
};

export type IconName = keyof typeof iconPaths;

export function icon(name: IconName) {
  return html`
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d=${iconPaths[name]} /></svg>`;
}
