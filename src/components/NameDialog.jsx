import { useState } from 'react';
import { Avatar, Button, Modal } from './ui.jsx';

export default function NameDialog({ initial = '', onDone }) {
  const [name, setName] = useState(initial);
  const trimmed = name.trim();

  return (
    <Modal open onClose={() => onDone(null)} labelledBy="name-title">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmed) onDone(trimmed);
        }}
      >
        <div className="flex items-center gap-3">
          {trimmed ? (
            <Avatar name={trimmed} size="lg" />
          ) : (
            <span className="size-12 rounded-full bg-zinc-200 dark:bg-zinc-800" />
          )}
          <div>
            <h2 id="name-title" className="text-lg font-semibold">
              {initial ? 'Change your name' : "What's your name?"}
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">Friends see it on the photos you add.</p>
          </div>
        </div>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          placeholder="Your name"
          className="mt-5 h-12 w-full rounded-2xl bg-zinc-100 px-4 text-base outline-none ring-teal-500 transition placeholder:text-zinc-400 focus:bg-white focus:ring-2 dark:bg-zinc-800 dark:focus:bg-zinc-900"
        />
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onDone(null)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!trimmed}>
            Continue
          </Button>
        </div>
      </form>
    </Modal>
  );
}
