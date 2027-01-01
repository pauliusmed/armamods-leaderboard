// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ModThumbnail } from './ModThumbnail';

describe('ModThumbnail', () => {
  it('uses the CDN URL from the payload without asking the Worker', () => {
    render(<ModThumbnail modId="A" modName="Alpha" thumbnailUrl="https://cdn/a.jpg" priority="eager" />);
    expect(screen.getByRole('img')).toHaveAttribute('src', 'https://cdn/a.jpg');
  });

  it('shows the initial and requests nothing when there is no image', () => {
    render(<ModThumbnail modId="A" modName="Alpha" thumbnailUrl={null} priority="eager" />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('A')).toBeInTheDocument();
  });
});
