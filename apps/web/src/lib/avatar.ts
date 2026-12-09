import { useEffect, useRef, useState } from 'react';
import type { UserProfile } from '@xq/core';
import { api, useAuth } from './api';

export interface AvatarSubject {
  id: string;
  guest?: boolean;
}

export function useMyAvatar(): string | null {
  const user = useAuth((state) => state.user);
  return user && !user.guest ? user.avatar ?? null : null;
}

export function useUserAvatars(users: (AvatarSubject | null | undefined)[]): Record<string, string | null> {
  const authUser = useAuth((state) => state.user);
  const [fetched, setFetched] = useState<Record<string, string | null>>({});
  const inFlight = useRef(new Map<string, Promise<string | null>>());

  const ids = Array.from(
    new Set(
      users
        .filter((u): u is AvatarSubject => !!u && !u.guest && !u.id.startsWith('g_'))
        .map((u) => u.id),
    ),
  );
  const idsKey = ids.join(',');

  useEffect(() => {
    let alive = true;
    const targets = idsKey ? idsKey.split(',') : [];
    for (const id of targets) {
      if (authUser && !authUser.guest && authUser.id === id && authUser.avatar !== undefined) continue;
      if (id in fetched) continue;
      let request = inFlight.current.get(id);
      if (!request) {
        request = api<{ user: UserProfile }>(`/api/users/${encodeURIComponent(id)}`)
          .then((res) => res.user.avatar ?? null)
          .catch(() => null)
          .finally(() => {
            inFlight.current.delete(id);
          });
        inFlight.current.set(id, request);
      }
      void request.then((avatar) => {
        if (alive) setFetched((prev) => (id in prev ? prev : { ...prev, [id]: avatar }));
      });
    }
    return () => {
      alive = false;
    };
  }, [idsKey, fetched, authUser?.id, authUser?.guest, authUser?.avatar]);

  const result: Record<string, string | null> = { ...fetched };
  if (authUser && !authUser.guest && authUser.avatar !== undefined) {
    result[authUser.id] = authUser.avatar;
  }
  return result;
}

export async function prepareAvatar(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件');
  if (file.size > 10 * 1024 * 1024) throw new Error('图片不能超过 10 MB');

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 192;
    canvas.height = 192;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理图片');
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
    const avatar = canvas.toDataURL('image/jpeg', 0.82);
    if (avatar.length > 130_000) throw new Error('图片处理后仍过大，请换一张');
    return avatar;
  } catch (error) {
    if (error instanceof Error && error.message !== 'The source image cannot be decoded.') throw error;
    throw new Error('无法读取图片，请选择 JPG、PNG 或 WebP 图片');
  } finally {
    URL.revokeObjectURL(url);
  }
}
