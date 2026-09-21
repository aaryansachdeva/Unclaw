// Several conversations per character, instead of the one rolling history
// each character used to have.
//
// STORAGE. The index lives at `unclaw.chats.<instanceId>` and holds the list
// plus which one is open. The turns themselves stay in useChatMemory, keyed
// `<instanceId>__<chatId>`, which means they keep the `unclaw.chat.` prefix
// the account-reset wipe already sweeps (App's clearLocalChatHistory) and
// useChatMemory needs no changes at all: it is handed a longer id and is none
// the wiser.
//
// MIGRATION. A character that already had a conversation has it at the bare
// `unclaw.chat.<instanceId>`. On first run here that history is moved under a
// chat id rather than orphaned, so nobody loses the thread they were in.

import { useCallback, useEffect, useRef, useState } from 'react';

export interface ChatSession {
  id: string;
  /** What the user sees. Auto-filled from the first thing they said until
   *  they rename it by hand. */
  name: string;
  /** Wall clock of the last turn, for ordering the browse list. */
  updatedAt: number;
  /** True while the name is still the automatic one, so the first user turn
   *  may overwrite it and a hand-typed name never gets clobbered. */
  autoNamed?: boolean;
}

interface Stored {
  currentId: string;
  chats: ChatSession[];
}

export const NEW_CHAT_NAME = 'New chat';

/** A title for a conversation, from the first thing the user said.
 *
 *  Cut at a word so it never ends mid-syllable, with the openers people
 *  start a sentence with but never want in a title taken off the front, and
 *  trailing punctuation dropped. "hey can you explain the neck seam thing?"
 *  becomes "Explain the neck seam thing". */
export function titleFrom(line: string): string {
  let t = line.replace(/\s+/g, ' ').trim();
  // Openers, stripped repeatedly: "hey, can you ..." sheds both.
  const opener = /^(hey|hi|hello|yo|ok|okay|so|um|uh|please|pls|can you|could you|would you|will you|i want you to|i need you to|tell me|help me)\b[\s,:-]*/i;
  for (let i = 0; i < 3 && opener.test(t); i++) t = t.replace(opener, '');
  if (!t) t = line.replace(/\s+/g, ' ').trim();
  if (t.length > 38) {
    const cut = t.slice(0, 38);
    const space = cut.lastIndexOf(' ');
    t = (space > 18 ? cut.slice(0, space) : cut).trim();
  }
  t = t.replace(/[\s.,;:!?'"\-]+$/, '');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : NEW_CHAT_NAME;
}

function indexKey(instanceId: string): string {
  return `unclaw.chats.${instanceId}`;
}

/** The turns key for a chat. Keeps the `unclaw.chat.` prefix. */
export function chatMemoryKey(instanceId: string, chatId: string): string {
  return `${instanceId}__${chatId}`;
}

function newId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function blank(): Stored {
  const id = newId();
  return { currentId: id, chats: [{ id, name: NEW_CHAT_NAME, updatedAt: Date.now(), autoNamed: true }] };
}

function load(instanceId: string): Stored {
  try {
    const raw = localStorage.getItem(indexKey(instanceId));
    if (raw) {
      const v = JSON.parse(raw) as Stored;
      if (v && Array.isArray(v.chats) && v.chats.length > 0 && typeof v.currentId === 'string') {
        // A currentId pointing at a chat that is gone would leave the pane
        // reading an empty key forever.
        if (!v.chats.some((c) => c.id === v.currentId)) v.currentId = v.chats[0].id;
        return v;
      }
    }
  } catch {
    // Unreadable index: fall through and start fresh rather than throw on
    // a render.
  }

  // First run for this character. Carry over the single conversation it had
  // before this existed, if there is one.
  const fresh = blank();
  try {
    const legacy = localStorage.getItem(`unclaw.chat.${instanceId}`);
    if (legacy && legacy !== '[]') {
      localStorage.setItem(`unclaw.chat.${chatMemoryKey(instanceId, fresh.currentId)}`, legacy);
      localStorage.removeItem(`unclaw.chat.${instanceId}`);
      fresh.chats[0].name = 'Earlier conversation';
      fresh.chats[0].autoNamed = false;
    }
    // Persist NOW, not on the first edit. The migration above has already
    // moved the old turns under a generated id and removed the key they came
    // from; if the index holding that id were only written later, a reload
    // before the next edit would mint a different id and strand the history
    // the user just carried over.
    save(instanceId, fresh);
  } catch {
    // No storage: the caller still gets a usable in-memory session.
  }
  return fresh;
}

function save(instanceId: string, v: Stored): void {
  try {
    localStorage.setItem(indexKey(instanceId), JSON.stringify(v));
  } catch {
    // Quota or private browsing: the session still works for this run.
  }
}

export interface ChatSessionsAPI {
  chats: ChatSession[];
  currentId: string;
  current: ChatSession | undefined;
  /** Start an empty conversation and switch to it. */
  newChat: () => void;
  switchTo: (id: string) => void;
  rename: (id: string, name: string) => void;
  /** Delete a conversation and its turns. Never leaves the character with
   *  none: removing the last one starts a fresh empty chat. */
  remove: (id: string) => void;
  /** Mark the current chat as just used, and name it from the first thing
   *  the user said if it is still carrying the automatic name. */
  noteActivity: (firstUserLine?: string) => void;
}

export function useChatSessions(instanceId: string): ChatSessionsAPI {
  const [state, setState] = useState<Stored>(() => load(instanceId));

  // Reload when the character changes. The ref guards the first run so the
  // initial state is not thrown away and re-read.
  const lastInstance = useRef(instanceId);
  useEffect(() => {
    if (lastInstance.current === instanceId) return;
    lastInstance.current = instanceId;
    setState(load(instanceId));
  }, [instanceId]);

  const write = useCallback((next: Stored) => {
    setState(next);
    save(instanceId, next);
  }, [instanceId]);

  const stateRef = useRef(state);
  stateRef.current = state;

  const newChat = useCallback(() => {
    const cur = stateRef.current;
    // Starting a second empty chat from an empty one is a no-op the user
    // would read as the button being broken, so just stay put.
    const id = newId();
    write({
      currentId: id,
      chats: [{ id, name: NEW_CHAT_NAME, updatedAt: Date.now(), autoNamed: true }, ...cur.chats],
    });
  }, [write]);

  const switchTo = useCallback((id: string) => {
    const cur = stateRef.current;
    if (id === cur.currentId || !cur.chats.some((c) => c.id === id)) return;
    write({ ...cur, currentId: id });
  }, [write]);

  const rename = useCallback((id: string, name: string) => {
    const cur = stateRef.current;
    const clean = name.trim().slice(0, 60);
    write({
      ...cur,
      chats: cur.chats.map((c) => (
        c.id === id ? { ...c, name: clean || NEW_CHAT_NAME, autoNamed: false } : c
      )),
    });
  }, [write]);

  const remove = useCallback((id: string) => {
    const cur = stateRef.current;
    try {
      localStorage.removeItem(`unclaw.chat.${chatMemoryKey(instanceId, id)}`);
    } catch { /* ignore */ }
    const rest = cur.chats.filter((c) => c.id !== id);
    if (rest.length === 0) {
      write(blank());
      return;
    }
    write({
      chats: rest,
      currentId: cur.currentId === id ? rest[0].id : cur.currentId,
    });
  }, [instanceId, write]);

  const noteActivity = useCallback((firstUserLine?: string) => {
    const cur = stateRef.current;
    const open = cur.chats.find((c) => c.id === cur.currentId);
    if (!open) return;
    const named = open.autoNamed && firstUserLine ? titleFrom(firstUserLine) : null;
    if (!named && Date.now() - open.updatedAt < 30_000) return;
    write({
      ...cur,
      chats: cur.chats.map((c) => (
        c.id === cur.currentId
          ? { ...c, updatedAt: Date.now(), ...(named ? { name: named, autoNamed: false } : null) }
          : c
      )),
    });
  }, [write]);

  return {
    chats: state.chats,
    currentId: state.currentId,
    current: state.chats.find((c) => c.id === state.currentId),
    newChat,
    switchTo,
    rename,
    remove,
    noteActivity,
  };
}
