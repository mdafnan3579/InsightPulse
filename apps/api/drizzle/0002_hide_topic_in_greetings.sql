-- WHY: greetings saved before this change contained the study's internal
-- topic ('... short interview about "<topic>". ...'). People answering must
-- never see it, so we remove the ' about "<topic>"' part from every greeting
-- that was already stored. New greetings are written without it.
UPDATE "messages"
SET "content" = regexp_replace("content", ' about "[^"]*"\.', '.')
WHERE "role" = 'assistant'
  AND "content" LIKE 'Hi, and thank you for taking part in this short interview about "%';
