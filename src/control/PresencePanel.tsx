// Control center: her presence clips (listening sounds, reactions, thinking fillers; src/voice/presence.ts). Click a
// clip to hear it through her face, or "Random" to play a take from a kind the way the app picks one.

import { useEffect, useMemo, useState } from 'react';
import { playPresence, presenceCharacters, presenceLibrary, type PresenceLibrary } from './api';

const ORDER = ['continuer', 'positive', 'sympathy', 'amused', 'surprise', 'thinking', 'ack', 'greeting'];
const LABEL: Record<string, string> = {
  continuer: 'Listening', positive: 'Good news', sympathy: 'Bad news', amused: 'Funny', surprise: 'Surprise',
  thinking: 'Thinking', ack: 'Got it', greeting: 'Hello',
};

export function PresencePanel({ onStatus }: { onStatus: (s: string) => void }) {
  const [chars, setChars] = useState<string[]>([]);
  const [who, setWho] = useState('');
  const [lib, setLib] = useState<PresenceLibrary | null>(null);
  const [open, setOpen] = useState<string>('continuer');
  const [last, setLast] = useState('');

  useEffect(() => {
    presenceCharacters().then((r) => { setChars(r.characters); setWho((w) => w || r.characters[0] || ''); })
      .catch(() => setChars([]));
  }, []);
  useEffect(() => {
    if (!who) return;
    presenceLibrary(who).then(setLib).catch(() => setLib(null));
  }, [who]);

  const groups = useMemo(() => {
    const g: Record<string, PresenceLibrary['clips']> = {};
    for (const c of lib?.clips ?? []) (g[c.category] ??= []).push(c);
    return ORDER.filter((k) => g[k]?.length).map((k) => [k, g[k]] as const);
  }, [lib]);

  const play = async (pick: { clip?: string; category?: string }) => {
    try {
      const r = await playPresence(who, pick);
      setLast(r.id);
      onStatus(`Played ${r.id}: "${r.text}" (${r.duration.toFixed(2)} s)`);
    } catch (e) {
      onStatus(`Could not play: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  if (!chars.length) {
    return (
      <div className="cc-panel cc-pad">
        <span className="cc-label">Listening sounds</span>
        <p className="cc-note">No clips yet. Make them with soul/tools/presence_gen.py.</p>
      </div>
    );
  }
  return (
    <div className="cc-panel cc-pad">
      <div className="cc-row">
        <span className="cc-label">Listening sounds</span>
        <span className="cc-grow" />
        {chars.length > 1 && (
          <select className="cc-input" value={who} onChange={(e) => setWho(e.target.value)}>
            {chars.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
      </div>
      {lib?.generated && <p className="cc-note">{lib.clips.length} clips · made {lib.generated}</p>}
      <div className="cc-facegroups">
      {groups.map(([cat, clips]) => (
        <details key={cat} open={open === cat} onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) setOpen(cat); }}>
          <summary>
            {LABEL[cat] ?? cat} <span className="cc-meta">· {clips.length}</span>
          </summary>
          <div className="cc-row" style={{ margin: '4px 0 6px' }}>
            <span className="cc-meta">{clips[0].mood}</span>
            <span className="cc-grow" />
            <button type="button" className="cc-btn ghost sm" onClick={() => void play({ category: cat })}>Random</button>
          </div>
          {clips.map((c) => (
            <div key={c.id} className={`cc-item${last === c.id ? ' on' : ''}`} onClick={() => void play({ clip: c.id })}
              title={`${c.id} · ${c.model} · heard "${c.heard ?? ''}"`}>
              <div className="cc-item-t">
                <span className="cc-item-n">{c.text}</span>
                <span className="cc-item-s">{c.duration.toFixed(2)} s · {c.model.replace('eleven_', '')}</span>
              </div>
            </div>
          ))}
        </details>
      ))}
      </div>
    </div>
  );
}
