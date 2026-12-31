import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { TaskDetailProvider, useTaskDetail } from './TaskDetailContext';

function Probe() {
  const { taskDetailId } = useTaskDetail();
  const { pathname, search } = useLocation();
  return <p>{`${taskDetailId} ${pathname}${search}`}</p>;
}

describe('TaskDetailProvider', () => {
  it('opens the task in the address, and takes it out of the address', () => {
    render(
      <MemoryRouter initialEntries={['/tasks?task=t1&toon=open']}>
        <TaskDetailProvider><Probe /></TaskDetailProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('t1 /tasks?toon=open')).toBeInTheDocument();
  });
});
