export type Env = "dev" | "live";

export interface SipgateUser {
  id: string;
  firstname: string;
  lastname: string;
}

/** A REGISTER device with the SIP credentials needed by Zoiper. */
export interface RegisterDevice {
  /** SIP username, e.g. "1126461e7". */
  username: string;
  /** Plaintext SIP password as returned by the API. */
  password: string;
  /** Device alias from the API, e.g. "VoIP-Telefon 1". */
  alias: string;
  /** Owning user's display name, e.g. "Flatulierendes Faultier". */
  ownerName: string;
}
