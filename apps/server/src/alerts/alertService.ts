import { normalizeNote } from '@aperture/shared/alertRules';
import type { AlertEvent, PriceAlert } from '@aperture/shared/alerts';
import { normalizeSymbol } from '@aperture/shared/symbols';
import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { saveInTime } from '../db/saveInTime.js';
import { nextUpdatedAt } from '../db/updatedAt.js';
import { ApiHttpError } from '../http/errors.js';
import type { CreateAlertBody, UpdateAlertBody } from './alertDtos.js';
import { AlertEntity } from './alertEntity.js';
import { AlertEventEntity } from './alertEventEntity.js';
import { toAlertEvent, toPriceAlert } from './alertMappers.js';

const notFound = (): ApiHttpError => new ApiHttpError('NOT_FOUND', 'Alert not found.');

/** A saved change: the alert as it is now, or the id of a deleted one. */
type AlertChange = { alert: PriceAlert } | { deletedId: string };

/** Price alert management. Evaluating alerts against prices is not part of this service. */
export class AlertService {
  private readonly dataSource: DataSource;
  private readonly now: () => Date;
  private readonly onChange: (change: AlertChange) => void;
  private readonly saveLimitMs: number;

  /**
   * `onChange` runs after each committed change, e.g. so live prices follow enabled alerts. A change that takes
   * longer than `saveLimitMs` is undone.
   */
  constructor(
    dataSource: DataSource,
    now: () => Date = () => new Date(),
    onChange: (change: AlertChange) => void = () => undefined,
    saveLimitMs = Infinity,
  ) {
    this.dataSource = dataSource;
    this.now = now;
    this.onChange = onChange;
    this.saveLimitMs = saveLimitMs;
  }

  /** Oldest first. */
  async list(): Promise<PriceAlert[]> {
    const rows = await this.dataSource.manager.find(AlertEntity, { order: { createdAt: 'ASC', id: 'ASC' } });
    return rows.map(toPriceAlert);
  }

  /** A new alert starts armed and, unless the input says otherwise, enabled. */
  async create(input: CreateAlertBody): Promise<PriceAlert> {
    const now = this.now();
    const alert = this.dataSource.manager.create(AlertEntity, {
      id: randomUUID(),
      symbol: normalizeSymbol(input.symbol),
      condition: input.condition,
      targetPrice: input.targetPrice,
      tag: input.tag,
      field: 'last',
      enabled: input.enabled ?? true,
      armed: true,
      note: normalizeNote(input.note),
      createdAt: now,
      updatedAt: now,
      lastTriggeredAt: null,
      lastTriggeredPrice: null,
      triggerCount: 0,
    });
    await saveInTime(this.dataSource, this.saveLimitMs, (manager) => manager.insert(AlertEntity, alert));
    const created = toPriceAlert(alert);
    this.onChange({ alert: created });
    return created;
  }

  /**
   * Applies the fields present in `input`. Changing the condition or target price, or enabling a
   * disabled alert, re-arms it. A request that changes nothing leaves updatedAt alone.
   */
  async update(id: string, input: UpdateAlertBody): Promise<PriceAlert> {
    const updated = await saveInTime(this.dataSource, this.saveLimitMs, async (manager) => {
      const current = await manager.findOne(AlertEntity, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) throw notFound();

      const next = {
        condition: input.condition ?? current.condition,
        targetPrice: input.targetPrice ?? current.targetPrice,
        tag: input.tag ?? current.tag,
        enabled: input.enabled ?? current.enabled,
        note: input.note === undefined ? current.note : normalizeNote(input.note),
        armed: current.armed,
      };
      const rearm =
        next.condition !== current.condition ||
        next.targetPrice !== current.targetPrice ||
        (next.enabled && !current.enabled);
      if (rearm) next.armed = true;

      const fields = Object.keys(next) as (keyof typeof next)[];
      if (fields.every((field) => next[field] === current[field])) return toPriceAlert(current);
      const changes = { ...next, updatedAt: nextUpdatedAt(this.now(), current.updatedAt) };
      await manager.update(AlertEntity, id, changes);
      return toPriceAlert(Object.assign(current, changes));
    });
    this.onChange({ alert: updated });
    return updated;
  }

  /** The trigger history, newest first. */
  async listEvents(limit: number): Promise<AlertEvent[]> {
    const rows = await this.dataSource.manager.find(AlertEventEntity, {
      order: { triggeredAt: 'DESC', id: 'DESC' },
      take: limit,
    });
    return rows.map(toAlertEvent);
  }

  /** Rejects with NOT_FOUND when no alert has this id. */
  async delete(id: string): Promise<void> {
    await saveInTime(this.dataSource, this.saveLimitMs, async (manager) => {
      const result = await manager.delete(AlertEntity, id);
      if (result.affected === 0) throw notFound();
    });
    this.onChange({ deletedId: id });
  }
}
