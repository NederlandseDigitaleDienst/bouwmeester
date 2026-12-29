import { useEffect, useRef } from 'react';
import { useNodesInitialized, useReactFlow, useStore, type FitViewOptions } from 'reactflow';

/**
 * Keeps the graph fitted to its canvas until someone moves it.
 *
 * reactflow's own `fitView` runs once, as soon as the nodes are measured. The
 * canvas can still be without a size at that moment, since the design system
 * elements around it lay out later, and reactflow then fits to its fallback of
 * 500 by 500: the graph ended up tiny in the corner of a wide canvas. This
 * fits again when the canvas gets its real size, and stops at the first
 * pointer or wheel action, so a resize never undoes what someone zoomed to.
 *
 * Render it inside `<ReactFlow>`.
 */
export function FitUntilTouched({ options }: { options: FitViewOptions }) {
  const { fitView } = useReactFlow();
  const initialized = useNodesInitialized();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const domNode = useStore((state) => state.domNode);
  const touched = useRef(false);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (!domNode) return;
    const stop = () => {
      touched.current = true;
    };
    domNode.addEventListener('pointerdown', stop, { capture: true });
    domNode.addEventListener('wheel', stop, { capture: true, passive: true });
    domNode.addEventListener('keydown', stop, { capture: true });
    return () => {
      domNode.removeEventListener('pointerdown', stop, { capture: true });
      domNode.removeEventListener('wheel', stop, { capture: true });
      domNode.removeEventListener('keydown', stop, { capture: true });
    };
  }, [domNode]);

  useEffect(() => {
    if (!initialized || touched.current) return;
    const frame = requestAnimationFrame(() => fitView(optionsRef.current));
    return () => cancelAnimationFrame(frame);
  }, [initialized, width, height, fitView]);

  return null;
}
