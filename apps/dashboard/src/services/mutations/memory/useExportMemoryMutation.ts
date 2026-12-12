import { useMutation } from '@tanstack/react-query';
import { getMemoryExport } from '@/services/api/memory';
import { downloadText, memoryExportFile } from '@/lib/download';

/** Export memories as JSON or Markdown and hand the text to the browser as a file. Nothing is cached. */
export function useExportMemoryMutation() {
  return useMutation({
    mutationFn: async (options: { format: 'json' | 'md'; repo?: string; all?: boolean }) => {
      const result = await getMemoryExport(options);
      const file = memoryExportFile(options.format, options.repo);
      downloadText(file.name, result.body, file.mime);
      return file.name;
    },
    meta: { ignoreError: true },
  });
}
