import type { Project } from '../../app/domain';

export class WorkspaceProjects {
  #id = '';
  #projects?: Project[];
  #error = '';
  #pending?: AbortController;

  constructor(
    private readonly listProjects: (workspaceId: string, signal: AbortSignal) => Promise<Project[]>,
    private readonly update: () => void,
  ) {}

  get id() { return this.#id; }
  get projects() { return this.#projects; }
  get error() { return this.#error; }

  cancel() {
    this.#pending?.abort();
  }

  select(id: string) {
    this.cancel();
    this.#id = id;
    this.#projects = undefined;
    this.#error = '';
    this.update();
  }

  async load() {
    this.cancel();
    const pending = new AbortController();
    this.#pending = pending;
    this.#projects = undefined;
    this.#error = '';
    this.update();
    try {
      const projects = await this.listProjects(this.#id, pending.signal);
      if (!pending.signal.aborted) this.#projects = projects;
    } catch (error) {
      if (!pending.signal.aborted) this.#error = error instanceof Error ? error.message : String(error);
    } finally {
      if (!pending.signal.aborted) this.update();
    }
  }
}
