import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Bubble, BubbleContent } from './bubble';
import { Message, MessageContent, MessageHeader } from './message';
import {
  isNearBottom,
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from './message-scroller';
import { EffortSelector, ModelSelector } from './model-selector';
import { PromptInput, PromptInputFooter, PromptInputSubmit, PromptInputTextarea, PromptInputTools } from './prompt-input';

describe('isNearBottom', () => {
  it('counts the last few pixels as the live edge', () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 })).toBe(true);
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 590, clientHeight: 400 })).toBe(true);
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 500, clientHeight: 400 })).toBe(false);
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 500, clientHeight: 400 }, 100)).toBe(true);
  });
});

describe('MessageScroller', () => {
  const thread = (button: boolean) =>
    renderToStaticMarkup(
      h(MessageScrollerProvider, {
        autoScroll: true,
        children: h(
          MessageScroller,
          null,
          h(
            MessageScrollerViewport,
            { 'aria-label': 'Thread' },
            h(MessageScrollerContent, null, h(MessageScrollerItem, { scrollAnchor: true }, 'question'), h(MessageScrollerItem, null, 'answer'))
          ),
          button ? h(MessageScrollerButton, { 'aria-label': 'Jump' }, 'Jump') : null
        ),
      })
    );

  it('renders a log viewport with an anchored user item', () => {
    const html = thread(false);
    expect(html).toContain('data-slot="message-scroller"');
    expect(html).toContain('role="log"');
    expect(html).toContain('aria-label="Thread"');
    expect(html.match(/data-scroll-anchor="true"/g)).toHaveLength(1);
    expect(html.match(/data-slot="message-scroller-item"/g)).toHaveLength(2);
  });

  it('hides the jump button while the view is at the live edge', () => {
    expect(thread(true)).not.toContain('message-scroller-button');
  });

  it('needs its provider', () => {
    expect(() => renderToStaticMarkup(h(MessageScrollerViewport))).toThrow(/MessageScrollerProvider/);
  });
});

describe('Message and Bubble', () => {
  it('puts a user bubble on the right and an assistant turn at full width', () => {
    const user = renderToStaticMarkup(h(Message, { from: 'user' }, h(MessageContent, null, h(Bubble, null, h(BubbleContent, null, 'hi')))));
    expect(user).toContain('data-from="user"');
    expect(user).toContain('justify-end');
    expect(user).toContain('data-variant="muted"');
    expect(user).toContain('whitespace-pre-wrap');
    const agent = renderToStaticMarkup(h(Message, { from: 'assistant' }, h(MessageHeader, null, 'kiro'), h(MessageContent, null, 'answer')));
    expect(agent).toContain('data-from="assistant"');
    expect(agent).toContain('justify-start');
    expect(agent).toContain('data-slot="message-header"');
  });

  it('offers primary and outline bubbles', () => {
    expect(renderToStaticMarkup(h(Bubble, { variant: 'primary' }, 'x'))).toContain('bg-primary');
    expect(renderToStaticMarkup(h(Bubble, { variant: 'outline' }, 'x'))).toContain('data-variant="outline"');
  });
});

describe('PromptInput', () => {
  it('renders the text area above an action bar', () => {
    const html = renderToStaticMarkup(
      h(
        PromptInput,
        null,
        h(PromptInputTextarea, { id: 'box', 'aria-label': 'Message' }),
        h(PromptInputFooter, null, h(PromptInputTools, null, 'left'), h(PromptInputTools, null, h(PromptInputSubmit, { 'aria-label': 'Send' })))
      )
    );
    expect(html).toContain('data-slot="prompt-input"');
    expect(html).toContain('data-slot="input-group-control"');
    expect(html).toContain('data-align="block-end"');
    expect(html.indexOf('<textarea')).toBeLessThan(html.indexOf('prompt-input-submit'));
  });

  it('turns Send into Stop while a turn runs', () => {
    const send = renderToStaticMarkup(h(PromptInputSubmit, { 'aria-label': 'Send' }));
    const stop = renderToStaticMarkup(h(PromptInputSubmit, { status: 'streaming', 'aria-label': 'Stop' }));
    expect(send).toContain('data-status="ready"');
    expect(send).toContain('rounded-full');
    expect(send).toContain('lucide-arrow-up');
    expect(stop).toContain('data-status="streaming"');
    expect(stop).toContain('lucide-square');
  });
});

describe('Model and Effort selectors', () => {
  it('show the chosen label on a pill, with the Effort prefix', () => {
    const model = renderToStaticMarkup(
      h(ModelSelector, {
        label: 'Model',
        value: 'gpt-5.5',
        options: [
          { value: 'gpt-5.4', label: 'GPT-5.4' },
          { value: 'gpt-5.5', label: 'GPT-5.5' },
        ],
        onValueChange: () => {},
      })
    );
    expect(model).toContain('data-selector="model"');
    expect(model).toContain('GPT-5.5');
    expect(model).not.toContain('GPT-5.4');
    const effort = renderToStaticMarkup(
      h(EffortSelector, { label: 'Effort', prefix: 'Effort', value: 'b', options: [{ value: 'b', label: 'Medium' }], onValueChange: () => {} })
    );
    expect(effort).toContain('data-selector="effort"');
    expect(effort).toMatch(/Effort<\/span>.*Medium/);
  });
});
