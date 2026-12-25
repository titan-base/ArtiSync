import type { Participant, Realtime } from "../../domain/ideas/operations";

type Connection = Participant & { tab: string; notify: () => void };

// 通知は再読込のきっかけだけにする。確定順序と配信内容は常に DB から取得する。
export function createRealtime(): Realtime {
  const rooms = new Map<string, Set<Connection>>();
  function publish(key: string) {
    rooms.get(key)?.forEach(c => c.notify());
  }
  return {
    publish,
    join(key, userId, tab, notify) {
      const room = rooms.get(key) ?? new Set<Connection>();
      const client = { userId, tab, notify, editingNodeId: null };
      room.add(client);
      rooms.set(key, room);
      publish(key);
      return () => {
        if (!room.delete(client)) return;
        if (!room.size) rooms.delete(key);
        else publish(key);
      };
    },
    list(key) {
      return Array.from(rooms.get(key) ?? [], ({ userId, editingNodeId }) => ({ userId, editingNodeId }));
    },
    editing(key, user, tab, node) {
      rooms.get(key)?.forEach(c => {
        if (c.userId === user && c.tab === tab) c.editingNodeId = node;
      });
      publish(key);
    },
  };
}
