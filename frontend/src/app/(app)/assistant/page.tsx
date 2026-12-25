import { ChatWorkspace } from "@/components/assistant/chat-workspace";

export const metadata = { title: "AI Assistant" };

export default function AssistantPage() {
  return <ChatWorkspace initialId={null} />;
}
