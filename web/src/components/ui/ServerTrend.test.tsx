// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ServerTrend } from './ServerTrend';

afterEach(cleanup);

describe('ServerTrend', () => {
  it('shows the change between the first and the last day', () => {
    render(<ServerTrend values={[1000, 990, 950]} />);
    expect(screen.getByText('↓ 5.0%')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Servers: 1,000 to 950 in 3 days' })).toBeInTheDocument();
  });

  it('gives no percentage for a handful of servers and no line without data', () => {
    const { container, rerender } = render(<ServerTrend values={[2, 2, 3]} />);
    expect(screen.queryByText(/%/)).toBeNull();
    expect(container.querySelector('polyline')).not.toBeNull();
    rerender(<ServerTrend values={undefined} />);
    expect(container.querySelector('polyline')).toBeNull();
  });

  it('draws a flat line without broken coordinates', () => {
    const { container } = render(<ServerTrend values={[0, 0, 0]} />);
    expect(container.querySelector('polyline')?.getAttribute('points')).toBe('2.0,14.0 36.0,14.0 70.0,14.0');
  });
});
