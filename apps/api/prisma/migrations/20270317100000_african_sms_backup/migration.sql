-- Every African market texts phone codes through Termii first, with Africa's Talking as the backup when Termii refuses
-- or cannot be reached (5 December 2026, the owner's request). Admins change the order per market afterwards.
UPDATE "countries"
SET "sms_providers" = ARRAY['termii', 'africas_talking']::TEXT[], "sms_provider" = 'termii'
WHERE "code" IN ('DZ','AO','BJ','BW','BF','BI','CV','CM','CF','TD','KM','CD','CG','CI','DJ','EG','GQ','ER','SZ','ET','GA','GM','GH','GN','GW','KE','LS','LR','LY','MG','MW','ML','MR','MU','MA','MZ','NA','NE','NG','RW','ST','SN','SC','SL','SO','ZA','SS','SD','TZ','TG','TN','UG','ZM','ZW');
