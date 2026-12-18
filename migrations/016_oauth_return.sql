-- Where to send the owner after signing in (e.g. back to the interview), chosen from a fixed list in code.
ALTER TABLE oauth_states ADD COLUMN return_to TEXT;
