'use client';

import { useState, useTransition } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import type { ActionResult } from '@/lib/actions';

export function ConfirmAction({
  title,
  description,
  command,
  trigger,
  action,
}: {
  title: string;
  description: string;
  command: string;
  trigger: string;
  action: () => Promise<ActionResult>;
}) {
  const [pending, start] = useTransition();
  const [toast, setToast] = useState<ActionResult | null>(null);

  return (
    <div className="flex flex-col items-end gap-2">
      <AlertDialog>
        <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>{trigger}</AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          <code className="block rounded-md bg-muted px-2 py-1 font-mono text-xs">{command}</code>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              disabled={pending}
              onClick={() => {
                start(async () => {
                  setToast(await action());
                });
              }}
            >
              {pending ? 'Running…' : 'Run'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {toast ? (
        <p role="status" className={`rounded-md border px-2 py-1 text-xs ${toast.ok ? 'text-synced' : 'text-error'}`}>
          {toast.message}
        </p>
      ) : null}
    </div>
  );
}
