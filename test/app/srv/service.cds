using { test.plugin as db } from '../db/schema';

service TestService {
  entity Items as projection on db.Items;
  function whoami() returns String;
}
