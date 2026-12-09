'use client';

import { useState, useTransition } from 'react';
import { Button } from '@acc/ui/components/button';
import { Checkbox } from '@acc/ui/components/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@acc/ui/components/dialog';
import { Label } from '@acc/ui/components/label';
import { Textarea } from '@acc/ui/components/textarea';
import { AgentBadge } from '@/components/common/agent-badge';
import { FormSelect } from '@/components/common/form-select';
import { Icon } from '@/components/common/icon';
import { handoffAgentSession } from '@/features/console/server/actions';
import type { AgentsPageData, ParticipantInfo, SessionState } from '@/features/console/server/agents';
import { useV } from '@/lib/i18n/use-i18n';

/** The agents of the session in the header: who took part, which ones run, which one works and which one holds the write turn. */
export function Participants({ state }: { state: SessionState }) {
  const v = useV();
  if (state.participants.length === 0) return null;
  return (
    <ul className="mt-1 flex flex-wrap items-center gap-1.5" aria-label={v('acp_participants_aria')} data-acp-participants>
      {state.participants.map((p) => {
        const writer = state.writer === p.agent;
        const status = p.working ? v('acp_p_working') : p.live ? v('acp_p_live') : v('acp_p_off');
        return (
          <li
            key={p.agent}
            className="inline-flex items-center gap-1"
            title={`${p.label}: ${status}${writer ? `, ${v('acp_p_writer')}` : ''}`}
            data-agent-live={p.live ? 'true' : 'false'}
          >
            <span
              className={`inline-block size-2 shrink-0 rounded-full ${p.working ? 'pulse bg-running' : p.live ? 'bg-synced' : 'border border-muted-foreground/50'}`}
              aria-hidden
            />
            <AgentBadge agent={p.agent} model={p.model} />
            {writer ? <Icon n="pencil" className="size-3 text-muted-foreground" /> : null}
            <span className="sr-only">{status}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Agent and model picker next to Send. The choice sticks for the session (the caller saves it). */
export function AgentPicker({
  agents,
  participants,
  agent,
  onAgent,
  model,
  onModel,
  readOnly,
  onReadOnly,
  mention,
  disabled,
}: {
  agents: AgentsPageData['agents'];
  participants: ParticipantInfo[];
  agent: string;
  onAgent: (id: string) => void;
  model: string;
  onModel: (id: string) => void;
  readOnly: boolean;
  onReadOnly: (on: boolean) => void;
  /** The agent an `@mention` in the text selects, when there is one: it overrides the picker for this message. */
  mention: string | null;
  disabled?: boolean;
}) {
  const v = useV();
  const joined = participants.find((p) => p.agent === agent);
  const label = (id: string) => agents.find((a) => a.id === id)?.label ?? participants.find((p) => p.agent === id)?.label ?? id;
  // An agent that is not one of the session's can be started when it has no problem; one that took part stays listed.
  const options = [
    ...agents.filter((a) => !a.problem || participants.some((p) => p.agent === a.id)).map((a) => ({ id: a.id, label: a.label })),
    ...participants.filter((p) => !agents.some((a) => a.id === p.agent)).map((p) => ({ id: p.agent, label: p.label })),
  ];
  const models = joined?.models ?? null;
  const target = mention ?? agent;
  return (
    <div className="flex flex-wrap items-center gap-2" data-acp-picker>
      <FormSelect
        value={target}
        onValueChange={onAgent}
        size="sm"
        disabled={disabled || options.length === 0}
        aria-label={v('acp_agent_pick')}
        triggerClassName="w-auto min-w-28"
        options={options.map((o) => ({
          value: o.id,
          label: (
            <span className="inline-flex items-center gap-1.5">
              {o.label}
              {participants.some((p) => p.agent === o.id) ? null : <span className="text-[10px] text-muted-foreground">+</span>}
            </span>
          ),
        }))}
      />
      {models && models.length > 1 && !mention ? (
        <FormSelect
          value={model || joined?.model || models[0]!.value}
          onValueChange={onModel}
          size="sm"
          disabled={disabled}
          aria-label={v('acp_model_pick')}
          triggerClassName="w-auto min-w-28"
          options={models.map((m) => ({ value: m.value, label: m.name }))}
        />
      ) : joined?.model && !mention ? (
        <span className="mono text-xs text-muted-foreground" title={v('acp_model_pick')}>
          {joined.model}
        </span>
      ) : null}
      <Label htmlFor="acp-readonly" className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground" title={v('acp_readonly_hint')}>
        <Checkbox id="acp-readonly" checked={readOnly} disabled={disabled} onCheckedChange={(on) => onReadOnly(on === true)} />
        {v('acp_readonly')}
      </Label>
      {mention ? <span className="text-xs text-muted-foreground">{v('acp_goes_to', { agent: label(mention) })}</span> : null}
      {!mention && !joined && target ? <span className="text-xs text-muted-foreground">{v('acp_will_join', { agent: label(target) })}</span> : null}
    </div>
  );
}

/** Hand the session to another agent: the target, an optional instruction, and Send. The handoff block is built by the server. */
export function HandoffDialog({
  sessionId,
  agents,
  participants,
  last,
  open,
  onOpenChange,
  onDone,
}: {
  sessionId: string;
  agents: AgentsPageData['agents'];
  participants: ParticipantInfo[];
  last: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const v = useV();
  const targets = [
    ...agents.filter((a) => !a.problem).map((a) => ({ id: a.id, label: a.label })),
    ...participants.filter((p) => !agents.some((a) => a.id === p.agent)).map((p) => ({ id: p.agent, label: p.label })),
  ].filter((a) => a.id !== last);
  const [to, setTo] = useState('');
  const [instruction, setInstruction] = useState('');
  const [readOnly, setReadOnly] = useState(false);
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  const chosen = targets.some((t) => t.id === to) ? to : (targets[0]?.id ?? '');
  const send = () => {
    setNote('');
    start(async () => {
      const result = await handoffAgentSession({
        sessionId,
        agent: chosen,
        ...(instruction.trim() ? { instruction: instruction.trim() } : {}),
        ...(readOnly ? { readOnly: true } : {}),
      });
      if (!result.ok) {
        setNote(result.message);
        return;
      }
      setInstruction('');
      onOpenChange(false);
      onDone();
    });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{v('acp_handoff_title')}</DialogTitle>
          <DialogDescription>{v('acp_handoff_desc')}</DialogDescription>
        </DialogHeader>
        {targets.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{v('acp_handoff_none')}</p>
        ) : (
          <div className="space-y-3">
            <div>
              <Label htmlFor="acp-handoff-to" className="lbl mb-1.5 block">
                {v('acp_handoff_to')}
              </Label>
              <FormSelect
                id="acp-handoff-to"
                value={chosen}
                onValueChange={setTo}
                triggerClassName="w-full"
                options={targets.map((t) => ({ value: t.id, label: t.label }))}
              />
            </div>
            <div>
              <Label htmlFor="acp-handoff-instr" className="lbl mb-1.5 block">
                {v('acp_handoff_instr')}
              </Label>
              <Textarea
                id="acp-handoff-instr"
                rows={3}
                value={instruction}
                placeholder={v('acp_handoff_ph')}
                onChange={(e) => setInstruction(e.target.value)}
                className="max-h-40 overflow-y-auto p-2.5 text-[13px]"
              />
            </div>
            <Label htmlFor="acp-handoff-ro" className="flex items-center gap-2 text-[13px] font-normal" title={v('acp_readonly_hint')}>
              <Checkbox id="acp-handoff-ro" checked={readOnly} onCheckedChange={(on) => setReadOnly(on === true)} />
              {v('acp_readonly')}
            </Label>
            {note ? (
              <p className="text-xs whitespace-pre-wrap text-destructive" role="alert">
                {note}
              </p>
            ) : null}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {v('acp_handoff_cancel')}
          </Button>
          <Button disabled={pending || !chosen || targets.length === 0} onClick={send}>
            {v('acp_handoff_send')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
