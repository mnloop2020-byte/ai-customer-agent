//  allow the agent to recognize when it needs more information from the customer in order to provide an accurate and helpful response, and to ask targeted clarification questions instead of trying to guess or make assumptions. This module analyzes the customer's message and the conversation history to identify any gaps in information that are necessary for understanding the customer's situation or intent, and generates specific clarification questions that the agent can ask to fill those gaps. It also includes a policy for when the agent should skip generating a response and instead focus solely on asking clarification questions, ensuring that the agent prioritizes gathering the necessary information before attempting to provide a solution or answer.

import { analyzeIncomingMessage } from "@/domain/agent";

export function contextClarificationExample() {
  const decision = analyzeIncomingMessage({
    body: "ماذا تقصد بـ 50 رسالة يوميًا؟",
    channel: "WEB_CHAT",
    conversationHistory: [
      { sender: "CUSTOMER", body: "نستقبل 50 رسالة يوميًا" },
      { sender: "CUSTOMER", body: "شخص واحد يرد على العملاء" },
      { sender: "AI", body: "مع 50 رسالة يوميًا وشخص واحد يرد، غالبًا يكون هناك ضغط أو تأخير في الرد." },
    ],
  });

  return {
    passed:
      decision.intentOverride.mode === "clarification_mode" &&
      decision.intentOverride.skipResponsePolicy === true &&
      decision.intentOverride.factType === "messages_per_day" &&
      decision.response === "",
    response: decision.response,
    intentOverride: decision.intentOverride,
  };
}
