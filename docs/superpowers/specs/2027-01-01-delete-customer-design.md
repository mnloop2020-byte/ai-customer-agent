# Delete a customer's data — design

Status: rules approved by the owner in chat on 2027-01-01; this document awaits review.

## 1. Why
A customer may ask a business to erase their data (KVKK in Turkey, GDPR, PDPL). Today nothing in the product can do it.

## 2. Rules (approved)
1. Only the workspace owner can delete a customer. Staff do not see the button, and the server refuses them.
2. Deletion is permanent. Nothing is hidden or kept "just in case", and there is no undo.
3. The owner sees what will be deleted and types the customer's name to confirm.
4. An upcoming appointment or an unanswered message is shown in the confirmation; it does not block the deletion.
5. What remains is one audit entry: who deleted a customer, and when. No name, phone, or message.
6. A deleted customer who writes again is a new customer; the agent remembers nothing.

## 3. What is deleted
| Data | How |
|---|---|
| Contact, phones/emails/visitor and WhatsApp ids, leads and facts, appointments, notes, consents, activity | deleting the `contact` row cascades (composite FKs, already in the schema) |
| Conversations, messages, transcripts, unanswered questions, agent runs | same cascade |
| Image and voice files | **not** covered by the cascade: code deletes them from `MediaStorage` |

No schema change is needed.

## 4. Behaviour
### 4.1 Deleting
`deleteContact(headers, contactId, typedName)` in one transaction (timeout 30 s):
1. Lock the customer's conversations (`FOR UPDATE`, ordered by id), then the contact. An agent turn locks the
   conversation first and the contact's rows after it, so the opposite order could deadlock.
2. Check the typed name against the current name.
3. Collect the message ids of every `message_media` row, whatever its status.
4. Delete the contact (cascade) and write the audit entry `contact.deleted` (`entityId` = contact id, no metadata).
5. Delete the files (`mediaKey(workspaceId, messageId)`), **then** commit.

If a file cannot be deleted, the transaction rolls back and the owner sees an error and tries again. Files already
removed stay removed; the customer never disappears from the screen while their files remain. Deleting a missing file is
not an error, so a second attempt works.

### 4.2 Things happening at the same moment
- **A file being downloaded** (`media/prepare.ts`): it is written first and its row updated after. If that update finds no
  row, the customer was deleted meanwhile, and the file is removed again.
- **An agent turn**: it finds no conversation under its lock, and sends and writes nothing.
- **A WhatsApp message being sent**: one already handed to Meta cannot be recalled; the rest are gone with their rows.
- **A message from the customer**: WhatsApp → processed again and stored as a new customer. Web Chat → the open page shows
  "unavailable"; after a reload it offers a new chat.

### 4.3 The name check
Compared after removing case, diacritics, spaces, punctuation and emoji, so "🌸 Sara 🌸" is confirmed with "sara". A name
with no letters or digits must match exactly (it can be copied from the dialog). Checked on the server too.

### 4.4 Screens
- Customer page, owner only: "Delete customer" under the existing "Edit" panel, away from everyday buttons.
- Dialog: counts of messages, images and voice notes; the upcoming appointment; "has a message without a reply"; "this
  cannot be undone"; the name field; the red button stays disabled until the name matches. Then → customers list, with a
  confirmation message that does not repeat the name.
- Other open inbox screens: conversations disappear only through deletion, so when the total falls the list reloads.

## 5. Limits (told to the owner)
- Deals, appointments and agent numbers on Home fall, because they are counted from the deleted rows.
- Outside our database: the customer's own phone, Meta, the AI and transcription providers (their retention terms are
  checked when each is chosen), alert emails already sent (they name the customer), and an image a staff browser cached
  (up to one hour). Backups: decided at the hosting stage.
- A person who wrote on both Web Chat and WhatsApp may be two customers; each is deleted separately.
- A catalog answer written from a customer's question is the business's own text and stays.
- The audit entry is stored but no screen shows the audit log yet.

## 6. Not now
Deleting one conversation, automatic deletion after a period, data export, deleting a whole workspace.

## 7. Approaches considered
- **A. Files inside the transaction, before the commit (chosen).** No new table; a failure is visible and repeatable.
  Cost: the transaction stays open while files are deleted.
- **B. A queue table of files to delete, emptied by the sweep.** Survives every crash, but adds a table and a state in
  which the customer is "deleted" while their files still exist. Better if files move to slow remote storage with many
  files per customer; `deleteContact` is the only place that would change.
- **C. Anonymise instead of delete.** Keeps the statistics, but message text and voice notes can identify a person.
