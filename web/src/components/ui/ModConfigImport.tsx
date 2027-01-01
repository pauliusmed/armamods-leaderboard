import { useState } from 'react';
import { parseServerConfig } from '@audit-config';
import { addSelected } from '../../lib/modSelection';
import { BottomSheet } from './BottomSheet';

const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** Opens a sheet that adds the mods of an existing config.json to the list. */
export function ModConfigImport() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setText('');
    setError(null);
  };

  const add = (config: string) => {
    try {
      addSelected(parseServerConfig(config).map(({ modId, name }) => ({ id: modId, name })));
      close();
    } catch {
      setError('No mods found. Paste the whole config.json or its "mods" part.');
    }
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError('This file is over 2 MB, so it is probably not a config.json.');
      return;
    }
    try {
      add(await file.text());
    } catch {
      setError('The file could not be read.');
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 text-[15px] font-medium text-copper-text underline underline-offset-4 hover:text-white"
      >
        Load my config.json
      </button>
      <BottomSheet open={open} onClose={close} label="Load my config.json">
        <div className="mx-auto max-w-3xl space-y-4">
          <p className="text-[15px] text-gray-300">
            See the total size of your current mods and which required mods are missing. The file is read in
            your browser and is not sent anywhere. Only the mods are taken: pinned versions and other settings are not kept.
          </p>
          <label className="block text-sm font-medium text-white">
            Paste config.json
            <textarea
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setError(null);
              }}
              spellCheck={false}
              className="mt-2 h-48 w-full resize-y border border-white/20 bg-black/40 p-3 font-mono text-sm text-gray-200 outline-none focus:border-copper-text"
            />
          </label>
          {error && <p role="alert" className="text-sm text-amber-200">{error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!text.trim()}
              onClick={() => add(text)}
              className="min-h-11 bg-tactical-orange px-5 text-sm font-bold text-black hover:bg-white disabled:opacity-40"
            >
              Add mods to my list
            </button>
            <label className="flex min-h-11 cursor-pointer items-center border border-white/20 px-4 text-sm font-medium text-white focus-within:border-copper-text hover:border-copper-text hover:text-copper-text">
              Choose a file
              <input
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={(event) => {
                  void readFile(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </label>
          </div>
        </div>
      </BottomSheet>
    </>
  );
}
