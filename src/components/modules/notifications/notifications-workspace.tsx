'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import styles from './notifications-workspace.module.css';

type NotificationItem = {
  id: string;
  facilityId: string | null;
  recipientDepartmentId: string | null;
  notificationType: string;
  title: string;
  body: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  status: 'unread' | 'read';
  readAt: string | null;
  sourceDomain: string | null;
  sourceEntityType: string | null;
  sourceEntityId: string | null;
  actionPath: string | null;
  actionLabel: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

type ApiEnvelope<T> = {
  success: boolean;
  data?: T;
  error?: { message?: string };
  meta?: { total?: number; page?: number; limit?: number; totalPages?: number };
};

const PAGE_SIZE = 30;

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function humanize(value: string) {
  return value.replace(/[._-]+/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase());
}

export function NotificationsWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const fetchPage = useCallback(async (start: number, append: boolean) => {
    if (!token) return;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError('');
    try {
      const status = filter === 'unread' ? '&status=unread' : '';
      const response = await fetch(`/api/v1/notifications?limit=${PAGE_SIZE}&offset=${start}${status}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const envelope = await response.json() as ApiEnvelope<{ items: NotificationItem[]; total: number; unreadCount: number }>;
      if (!response.ok || !envelope.success || !envelope.data) {
        throw new Error(envelope.error?.message || 'Notifications could not be loaded.');
      }
      setItems((current) => append ? [...current, ...envelope.data!.items] : envelope.data!.items);
      setUnreadCount(envelope.data.unreadCount);
      setTotal(envelope.data.total);
      setOffset(start + envelope.data.items.length);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Notifications could not be loaded.');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [filter, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void fetchPage(0, false); }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchPage]);

  const visibleItems = useMemo(
    () => filter === 'unread' ? items.filter((item) => item.status === 'unread') : items,
    [filter, items],
  );

  const markRead = async (id: string) => {
    if (!token || savingId) return;
    setSavingId(id);
    setError('');
    try {
      const response = await fetch(`/api/v1/notifications/${id}/read`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const envelope = await response.json() as ApiEnvelope<NotificationItem>;
      if (!response.ok || !envelope.success || !envelope.data) {
        throw new Error(envelope.error?.message || 'Notification could not be marked as read.');
      }
      setItems((current) => current.map((item) => item.id === id ? envelope.data! : item));
      setUnreadCount((current) => Math.max(0, current - 1));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Notification could not be marked as read.');
    } finally {
      setSavingId(null);
    }
  };

  if (!token) return null;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <div className={styles.eyebrow}><Icon name="bell" size={14} /> HOSPITAL WORKSPACE</div>
          <h1>Notifications</h1>
          <p>Updates addressed to your account, within your authorized hospital scopes.</p>
        </div>
        <div className={styles.count} aria-live="polite">
          <span className={styles.countNumber}>{unreadCount}</span>
          <span>unread</span>
        </div>
      </header>

      <section className={styles.panel} aria-label="Notification history">
        <div className={styles.toolbar}>
          <div className={styles.tabs} role="group" aria-label="Filter notifications">
            <button type="button" className={filter === 'all' ? styles.activeTab : ''} onClick={() => setFilter('all')}>All updates</button>
            <button type="button" className={filter === 'unread' ? styles.activeTab : ''} onClick={() => setFilter('unread')}>Unread <span>{unreadCount}</span></button>
          </div>
          <span className={styles.total}>{total} {total === 1 ? 'notification' : 'notifications'}</span>
        </div>

        {error && <div className={styles.error} role="alert"><span>{error}</span><button type="button" onClick={() => void fetchPage(0, false)}>Try again</button></div>}

        {loading ? (
          <div className={styles.state} role="status"><span className={styles.spinner} /><strong>Loading notifications</strong><span>Your in-app updates will appear here.</span></div>
        ) : visibleItems.length === 0 ? (
          <div className={styles.state}>
            <div className={styles.emptyIcon}><Icon name="check" size={20} /></div>
            <strong>{filter === 'unread' ? 'You are all caught up' : 'No notifications yet'}</strong>
            <span>{filter === 'unread' ? 'New unread updates will show here.' : 'Updates addressed to your account will appear here.'}</span>
          </div>
        ) : (
          <div className={styles.list}>
            {visibleItems.map((item) => (
              <article className={`${styles.item} ${item.status === 'unread' ? styles.unread : ''}`} key={item.id}>
                <span className={`${styles.marker} ${styles[`marker_${item.priority}`]}`} aria-hidden="true">
                  {item.status === 'unread' ? <span /> : <Icon name="check" size={13} />}
                </span>
                <div className={styles.content}>
                  <div className={styles.itemTop}>
                    <div className={styles.labels}>
                      <span className={styles.category}>{humanize(item.notificationType)}</span>
                      <span className={`${styles.priority} ${styles[`priority_${item.priority}`]}`}>{item.priority}</span>
                    </div>
                    <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
                  </div>
                  <h2>{item.title}</h2>
                  <p className={styles.message}>{item.body}</p>
                  {item.sourceDomain && item.sourceEntityType && <p className={styles.source}>From {humanize(item.sourceDomain)} · {humanize(item.sourceEntityType)}</p>}
                  <div className={styles.actions}>
                    {item.actionPath && item.actionLabel && <Link className={styles.actionLink} href={item.actionPath}>{item.actionLabel}<Icon name="arrow" size={13} /></Link>}
                    {item.status === 'unread' && <button type="button" className={styles.markRead} disabled={savingId !== null} onClick={() => void markRead(item.id)}>
                      {savingId === item.id ? 'Saving…' : 'Mark as read'}
                    </button>}
                    {item.status === 'read' && item.readAt && <span className={styles.readAt}>Read {formatDate(item.readAt)}</span>}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {!loading && offset < total && <div className={styles.moreRow}>
          <button type="button" disabled={loadingMore} onClick={() => void fetchPage(offset, true)}>
            {loadingMore ? 'Loading…' : 'Load more'}
          </button>
        </div>}
      </section>
      <p className={styles.retentionNote}>Read updates remain in your notification history.</p>
    </main>
  );
}
