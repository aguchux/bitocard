// The dashboards' shared blocks (the admin home and Seller HQ's): what needs attention, area cards with See more,
// ranked bars, Africa's tile map (a card on pointing at a country) and country names; and a table whose search starts filled in from a link.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Boxes } from 'lucide-react';
import { AfricaTileMap, africaTiles, AttentionStrip, Bars, countryName, DataTable, GlanceCard } from '../src';

afterEach(cleanup);

describe('the dashboard blocks', () => {
  test('attention shows only what is waiting, linking to it, else the calm line', () => {
    const { rerender } = render(
      <AttentionStrip
        items={[
          { key: 'a', label: 'disputes to answer', count: 2, href: '/disputes', tone: 'red' },
          { key: 'b', label: 'tickets', count: 0, href: '/support', tone: 'blue' },
        ]}
      />,
    );
    expect(screen.getByRole('link', { name: /2 disputes to answer/ }).getAttribute('href')).toBe('/disputes');
    expect(screen.queryByText('tickets')).toBeNull();
    rerender(<AttentionStrip items={[]} clear="All clear." />);
    expect(screen.getByText('All clear.')).toBeTruthy();
  });

  test('a card lists its numbers and text values, links rows and See more', () => {
    render(<GlanceCard title="Orders" icon={Boxes} href="/orders" rows={[{ label: 'Failed', value: 1200, tone: 'red', href: '/orders?status=failed' }, { label: 'Rate', value: '98%' }]} />);
    expect(screen.getByRole('link', { name: '1,200' }).getAttribute('href')).toBe('/orders?status=failed');
    expect(screen.getByText('98%')).toBeTruthy();
    expect(screen.getByRole('link', { name: /See more/ }).getAttribute('href')).toBe('/orders');
  });

  test('bars show their number or what to show instead, and say when empty', () => {
    const { rerender } = render(<Bars items={[{ label: 'MTN', value: 3, display: '3 · ₦3,000' }]} empty="None." />);
    expect(screen.getByText('3 · ₦3,000')).toBeTruthy();
    rerender(<Bars items={[]} empty="None." />);
    expect(screen.getByText('None.')).toBeTruthy();
  });

  test('the tile map has every tile, shades counts and links only when asked', () => {
    const { rerender } = render(<AfricaTileMap values={new Map([['NG', 1500]])} noun="orders" />);
    expect(screen.getByRole('img', { name: 'Map of Africa: orders per country' })).toBeTruthy();
    const nigeria = screen.getByLabelText('Nigeria: 1,500 orders');
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.mouseEnter(nigeria);
    expect(screen.getByRole('status').textContent).toBe('Nigeria1,500 orders · 100%');
    expect(screen.queryAllByRole('link').length).toBe(0);
    rerender(<AfricaTileMap values={new Map()} noun="resellers" href={code => `/resellers?country=${code}`} />);
    expect(screen.getAllByRole('link').length).toBe(Object.keys(africaTiles).length);
    expect(countryName('GH')).toBe('Ghana');
    expect(countryName('WW')).toBe('Anywhere');
  });

  test('a table starts its search with what a link asked for, and asks the page for it', async () => {
    const onSearch = vi.fn();
    render(<DataTable rows={[]} rowKey={() => 'x'} columns={[]} onSearch={onSearch} initialSearch="insufficient_funds" />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('insufficient_funds');
    await vi.waitFor(() => expect(onSearch).toHaveBeenCalledWith('insufficient_funds'));
  });
});
