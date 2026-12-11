export const diagnosticMessages = () => {
  const monaco = (
    globalThis as typeof globalThis & {
      monaco: { editor: { getModelMarkers(filter: object): { message: string }[] } };
    }
  ).monaco;
  return monaco.editor.getModelMarkers({}).map(marker => marker.message);
};
