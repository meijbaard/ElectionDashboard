export const omschrijving = 'accounts, koppelingen per gemeente en partij, sessies, tweede factor, audit';

// Tokens en passkey-id's zijn hoofdlettergevoelig: ascii_bin, niet de
// standaard-collatie die 'A' en 'a' gelijk vindt.
const BIN = 'CHARACTER SET ascii COLLATE ascii_bin';
const TABEL = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export async function run({ db, tabelBestaat }) {
  const maak = async (naam, sql) => { if (!(await tabelBestaat(naam))) await db.query(sql); };

  // Het register van gemeenten komt uit de openbare data (registerlib.mjs);
  // deze tabel bestaat om koppelingen en auditregels een vaste sleutel te geven.
  await maak('gemeenten', `CREATE TABLE gemeenten (
      id    INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      code  VARCHAR(6)   NOT NULL UNIQUE,
      slug  VARCHAR(80)  NOT NULL UNIQUE,
      naam  VARCHAR(120) NOT NULL
    ) ${TABEL}`);

  await maak('gebruikers', `CREATE TABLE gebruikers (
      id              INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      email           VARCHAR(190) NOT NULL UNIQUE,
      naam            VARCHAR(120) NOT NULL,
      -- Leeg tot de uitnodiging is aangenomen: zonder hash kan niemand inloggen.
      wachtwoord_hash VARCHAR(255) NULL,
      platformrol     ENUM('admin') NULL,
      actief          TINYINT(1) NOT NULL DEFAULT 1,
      -- Versleuteld (sleutellib.mjs); backup-codes als lijst van hashes.
      totp_geheim     VARCHAR(255) NULL,
      backup_codes    TEXT NULL,
      laatst_ingelogd DATETIME NULL,
      aangemaakt      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ${TABEL}`);

  // partij '' = alle partijen in die gemeente. Een lege tekst en geen NULL,
  // omdat een UNIQUE-sleutel NULL's niet als gelijk ziet en dezelfde koppeling
  // dan twee keer kan bestaan.
  await maak('koppelingen', `CREATE TABLE koppelingen (
      id             INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      gebruiker_id   INT UNSIGNED NOT NULL,
      gemeente_id    INT UNSIGNED NOT NULL,
      partij         VARCHAR(80) NOT NULL DEFAULT '',
      rol            ENUM('partij_beheerder', 'partij_lid') NOT NULL,
      toegekend_door INT UNSIGNED NULL,
      aangemaakt     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uniek (gebruiker_id, gemeente_id, partij),
      KEY per_gemeente (gemeente_id, partij),
      CONSTRAINT koppeling_gebruiker FOREIGN KEY (gebruiker_id) REFERENCES gebruikers (id) ON DELETE CASCADE,
      CONSTRAINT koppeling_gemeente FOREIGN KEY (gemeente_id) REFERENCES gemeenten (id)
    ) ${TABEL}`);

  await maak('sessies', `CREATE TABLE sessies (
      token_hash      CHAR(64) ${BIN} NOT NULL PRIMARY KEY,
      gebruiker_id    INT UNSIGNED NOT NULL,
      aangemaakt      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      verloopt        DATETIME NOT NULL,
      laatst_actief   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      herbevestigd_op DATETIME NULL,
      KEY per_gebruiker (gebruiker_id),
      KEY op_verloop (verloopt),
      CONSTRAINT sessie_gebruiker FOREIGN KEY (gebruiker_id) REFERENCES gebruikers (id) ON DELETE CASCADE
    ) ${TABEL}`);

  await maak('passkeys', `CREATE TABLE passkeys (
      id              INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      gebruiker_id    INT UNSIGNED NOT NULL,
      credential_id   VARCHAR(512) ${BIN} NOT NULL UNIQUE,
      public_key      BLOB NOT NULL,
      teller          BIGINT UNSIGNED NOT NULL DEFAULT 0,
      transports      VARCHAR(190) NULL,
      naam            VARCHAR(80) NOT NULL,
      aangemaakt      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      laatst_gebruikt DATETIME NULL,
      KEY per_gebruiker (gebruiker_id),
      CONSTRAINT passkey_gebruiker FOREIGN KEY (gebruiker_id) REFERENCES gebruikers (id) ON DELETE CASCADE
    ) ${TABEL}`);

  // Uitnodigingen en wachtwoordresets: eenmalige links, alleen de hash staat hier.
  await maak('toegangstokens', `CREATE TABLE toegangstokens (
      token_hash   CHAR(64) ${BIN} NOT NULL PRIMARY KEY,
      gebruiker_id INT UNSIGNED NOT NULL,
      doel         ENUM('uitnodiging', 'reset') NOT NULL,
      verloopt     DATETIME NOT NULL,
      gebruikt_op  DATETIME NULL,
      aangemaakt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY per_gebruiker (gebruiker_id),
      CONSTRAINT token_gebruiker FOREIGN KEY (gebruiker_id) REFERENCES gebruikers (id) ON DELETE CASCADE
    ) ${TABEL}`);

  // Alleen toevoegen, nooit wijzigen. Geen verwijzende sleutels: een regel
  // moet blijven staan als het account of de gemeente verdwijnt.
  await maak('audit_log', `CREATE TABLE audit_log (
      id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      tijd         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      gebruiker_id INT UNSIGNED NULL,
      gemeente_id  INT UNSIGNED NULL,
      actie        VARCHAR(80) NOT NULL,
      doel         VARCHAR(190) NULL,
      details      TEXT NULL,
      ip           VARCHAR(45) NULL,
      KEY op_tijd (tijd),
      KEY per_gemeente (gemeente_id, tijd),
      KEY per_gebruiker (gebruiker_id, tijd)
    ) ${TABEL}`);
}
