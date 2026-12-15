// The WhatsApp link (Baileys auth state) kept in the assistant's own table, not in files.
// On Railway the disk is wiped on every deploy; in the database the link survives, so the
// owner pairs once and never again (until he unlinks the device on the phone).
import { db } from './store';

const PREFIX = 'wa:';

export async function useDbAuthState(B: any) {
  const read = async (name: string) => {
    const row = await db.assistantKV.findUnique({ where: { key: PREFIX + name } });
    return row ? JSON.parse(row.value, B.BufferJSON.reviver) : null;
  };
  const write = async (name: string, value: unknown) => {
    const v = JSON.stringify(value, B.BufferJSON.replacer);
    await db.assistantKV.upsert({ where: { key: PREFIX + name }, create: { key: PREFIX + name, value: v }, update: { value: v } });
  };
  const remove = async (name: string) => {
    await db.assistantKV.deleteMany({ where: { key: PREFIX + name } });
  };

  const creds = (await read('creds')) || B.initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type: string, ids: string[]) => {
          const out: Record<string, any> = {};
          await Promise.all(
            ids.map(async (id) => {
              let value = await read(`${type}-${id}`);
              if (type === 'app-state-sync-key' && value) value = B.proto.Message.AppStateSyncKeyData.fromObject(value);
              out[id] = value;
            }),
          );
          return out;
        },
        set: async (data: Record<string, Record<string, unknown>>) => {
          const tasks: Promise<unknown>[] = [];
          for (const category in data) {
            for (const id in data[category]) {
              const value = data[category][id];
              tasks.push(value ? write(`${category}-${id}`, value) : remove(`${category}-${id}`));
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: () => write('creds', creds),
  };
}

/** Forgets the link entirely (unlinked from the phone, or a fresh pairing). */
export async function clearDbAuthState() {
  await db.assistantKV.deleteMany({ where: { key: { startsWith: PREFIX } } });
}
