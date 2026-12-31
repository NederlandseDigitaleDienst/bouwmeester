import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * A search field whose value lives in the URL.
 *
 * `input` is what the field shows and follows every keystroke; `query` is what
 * the URL holds, `delay` ms after the last one. The URL only reaches the field
 * when something else changed it (back, or a link to the same page): with an
 * effect in both directions, a letter typed while the previous value was on its
 * way to the URL was overwritten, and a link that cleared the search was undone.
 */
export function useSearchParamInput(key: string, delay = 200) {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get(key) ?? '';
  const [input, setInput] = useState(query);
  /** The value the URL holds, as far as this field has seen. */
  const seen = useRef(query);
  /**
   * What this field wrote and has not seen in the URL yet. More than one on a
   * slow phone: there the next value is written before the last one arrives.
   */
  const underway = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The updater form of setSearchParams starts from the params of the render it
  // came from, so the timer needs the latest one.
  const setParams = useRef(setSearchParams);
  useEffect(() => {
    setParams.current = setSearchParams;
  });

  useEffect(() => {
    if (query === seen.current) return;
    seen.current = query;
    const own = underway.current.lastIndexOf(query);
    if (own >= 0) {
      underway.current.splice(0, own + 1);
      return;
    }
    underway.current = [];
    clearTimeout(timer.current);
    setInput(query);
  }, [query]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const onInput = useCallback(
    (value: string) => {
      setInput(value);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        if (value === (underway.current.at(-1) ?? seen.current)) return;
        underway.current.push(value);
        setParams.current(
          (prev) => {
            if (value) prev.set(key, value);
            else prev.delete(key);
            return prev;
          },
          { replace: true },
        );
      }, delay);
    },
    [key, delay],
  );

  return { input, onInput, query };
}
