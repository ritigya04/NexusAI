"use client";

import { useParams } from "next/navigation";

import { ChatWorkspace } from "@/components/assistant/chat-workspace";

export default function ConversationPage() {
  const { id } = useParams<{ id: string }>();
  return <ChatWorkspace key={id} initialId={id} />;
}
