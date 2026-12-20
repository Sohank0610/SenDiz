'use client';
import { Button, Input, Select } from '@sendiz/ui';
import { X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { addSlotAction, removeSlotAction } from '@/server/posts';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function SlotsPanel({ workspaceId, slots }: { workspaceId: string; slots: { id: string; weekday: number; time: string }[] }) {
  const router = useRouter();
  const [day, setDay] = useState(1);
  const [time, setTime] = useState('10:00');
  const [pending, start] = useTransition();
  const sorted = [...slots].sort((a, b) => a.weekday - b.weekday || a.time.localeCompare(b.time));
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {sorted.length === 0 && <p className="text-sm text-muted-foreground">No posting slots yet. Slots power “Next free slot” in the composer.</p>}
        {sorted.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm">
            {DAYS[s.weekday]} {s.time.slice(0, 5)}
            <button type="button" aria-label="Remove slot" disabled={pending} onClick={() => start(async () => { await removeSlotAction({ workspaceId, slotId: s.id }); router.refresh(); })}><X className="size-3" /></button>
          </span>
        ))}
      </div>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => { await addSlotAction({ workspaceId, weekday: day, time }); router.refresh(); }); }}>
        <Select className="w-28" aria-label="Day" value={day} onChange={(e) => setDay(Number(e.target.value))}>
          {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
        </Select>
        <Input className="w-32" type="time" aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} />
        <Button size="sm" type="submit" disabled={pending}>Add slot</Button>
        <Button size="sm" type="button" variant="ghost" disabled={pending} onClick={() => start(async () => { for (let d = 1; d <= 5; d++) for (const t of ['09:30', '13:00', '18:30']) await addSlotAction({ workspaceId, weekday: d, time: t }); router.refresh(); })}>Add weekday defaults</Button>
      </form>
    </div>
  );
}
