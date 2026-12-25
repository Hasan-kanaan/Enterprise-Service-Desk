const EASY_QUESTION_CHARS = 160;
const EASY_TICKET_CHARS = 400;
const EASY_PASSAGES = 3;
const DIRECT_ANSWER = 3;

export const isEasyQuestion = (chat: {
  text: string;
  earlierMessages: number;
  earlierDrafts: number;
}) =>
  chat.earlierMessages === 0 &&
  chat.earlierDrafts === 0 &&
  chat.text.length <= EASY_QUESTION_CHARS &&
  !chat.text.includes('\n');

export const isEasyTicket = (ticket: {
  title: string;
  description: string;
  relevance: (number | null)[];
}) =>
  ticket.title.length + ticket.description.length <= EASY_TICKET_CHARS &&
  ticket.relevance.length > 0 &&
  ticket.relevance.length <= EASY_PASSAGES &&
  ticket.relevance.includes(DIRECT_ANSWER);
