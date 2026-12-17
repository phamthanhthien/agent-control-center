import { useMutation } from '@tanstack/react-query';
import { sendAcpPrompt } from '@/services/api/acp';

/** Send a message. The turn runs on the server; its rows and state come back over the ACP stream. */
export function useSendPromptMutation() {
  return useMutation({
    mutationFn: sendAcpPrompt,
    meta: { ignoreError: true },
  });
}
