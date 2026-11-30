-- Conversations that existed before Part 4a count as read: the read mark starts at their last message,
-- so unreadCount (0) equals "INBOUND messages with seq > lastReadSeq" for every row.
UPDATE "conversation" SET "lastReadSeq" = "lastSeq", "unreadCount" = 0;
