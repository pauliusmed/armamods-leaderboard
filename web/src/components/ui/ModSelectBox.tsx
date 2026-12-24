import { toggleSelected, useModSelection } from '../../lib/modSelection';

interface ModSelectBoxProps {
  mod: { id: string; name: string; sizeBytes?: number | null };
}

/** Checkbox that adds a mod to the server config list; the label gives it a 44px target. */
export function ModSelectBox({ mod }: ModSelectBoxProps) {
  const checked = useModSelection().some((m) => m.id === mod.id.toUpperCase());
  return (
    <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        checked={checked}
        onChange={() => toggleSelected(mod)}
        aria-label={`Add ${mod.name} to config`}
        className="h-5 w-5 cursor-pointer accent-tactical-orange"
      />
    </label>
  );
}
