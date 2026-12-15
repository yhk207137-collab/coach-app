import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

// Opens something (a "new" form, a summary) when the address asks for it, e.g. /clients?new=1,
// then takes the word out of the address so a refresh or "back" does not open it again.
// Works also when the page is already open and only the address changes.
export function useLinkValue(name: string): [string | null, (v: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const [value, setValue] = useState<string | null>(null);
  const fromLink = params.get(name);
  useEffect(() => {
    if (!fromLink) return;
    setValue(fromLink);
    const next = new URLSearchParams(params);
    next.delete(name);
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromLink]);
  return [value, setValue];
}

export function useLinkFlag(name = 'new'): [boolean, (v: boolean) => void] {
  const [value, setValue] = useLinkValue(name);
  return [value !== null, (v: boolean) => setValue(v ? '1' : null)];
}
