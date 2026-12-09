import { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { ROOM_CHAT_MAX_LENGTH, type Color, type RoomChatMessage } from '@xq/core';

export function RoomChat({ messages, me, connected, onSend, onError }: {
  messages: RoomChatMessage[];
  me: Color | null;
  connected: boolean;
  onSend: (text: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const disabled = !connected || !me;

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);

  const send = async () => {
    const value = text.trim();
    if (!value || disabled || sending) return;
    setSending(true);
    try {
      await onSend(value);
      setText((current) => current.trim() === value ? '' : current);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="room-chat">
      <div className="room-chat-heading">聊天</div>
      <div className="room-chat-messages" ref={list} aria-live="polite">
        {messages.map((message) => (
          <div className={`room-chat-message ${message.color ?? 'spectator'} ${message.color === me ? 'mine' : ''}`} key={message.id}>
            <b title={message.name}>{message.name}：</b>
            <span>{message.text}</span>
          </div>
        ))}
      </div>
      <form className="room-chat-compose" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <input
          aria-label="聊天消息"
          maxLength={ROOM_CHAT_MAX_LENGTH}
          value={text}
          disabled={disabled}
          placeholder={!connected ? '等待重新连接…' : !me ? '观战时可查看消息' : '输入消息'}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" aria-label="发送消息" title="发送消息" disabled={disabled || sending || !text.trim()}><Send size={17} aria-hidden="true" /></button>
      </form>
    </section>
  );
}
