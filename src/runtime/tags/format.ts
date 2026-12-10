import type { Format } from './constraint.js';

/** Validates an RFC 5322 email address (`Format<'email'>`). */
export type Email = Format<'email'>;
/** Validates an internationalized RFC 6531 email address (`Format<'idn-email'>`). */
export type IdnEmail = Format<'idn-email'>;
/** Validates a canonical UUID string (`Format<'uuid'>`). */
export type UUID = Format<'uuid'>;
/** Validates a full URL string (`Format<'url'>`). */
export type URL = Format<'url'>;
/** Validates a dotted-quad IPv4 address (`Format<'ipv4'>`). */
export type IPv4 = Format<'ipv4'>;
/** Validates an IPv6 address (`Format<'ipv6'>`). */
export type IPv6 = Format<'ipv6'>;
/** Validates an RFC 3339 full-date string (`YYYY-MM-DD`). */
export type Date = Format<'date'>;
/** Validates an RFC 3339 date-time string with timezone offset. */
export type DateTime = Format<'date-time'>;
/** Validates a base64-encoded string (`Format<'byte'>`). */
export type Byte = Format<'byte'>;
/** Marks a password string format (`Format<'password'>`). */
export type Password = Format<'password'>;
/** Validates a syntactically valid regular expression string (`Format<'regex'>`). */
export type Regex = Format<'regex'>;
/** Validates an RFC 1123 ASCII hostname (`Format<'hostname'>`). */
export type Hostname = Format<'hostname'>;
/** Validates an internationalized hostname (`Format<'idn-hostname'>`). */
export type IdnHostname = Format<'idn-hostname'>;
/** Validates an RFC 3986 URI (`Format<'uri'>`). */
export type URI = Format<'uri'>;
/** Validates an RFC 3986 URI reference (`Format<'uri-reference'>`). */
export type UriReference = Format<'uri-reference'>;
/** Validates an RFC 3987 IRI (`Format<'iri'>`). */
export type IRI = Format<'iri'>;
/** Validates an RFC 3987 IRI reference (`Format<'iri-reference'>`). */
export type IriReference = Format<'iri-reference'>;
/** Validates an RFC 6570 URI template (`Format<'uri-template'>`). */
export type UriTemplate = Format<'uri-template'>;
/** Validates an RFC 3339 full-time string (`HH:MM:SSZ`). */
export type Time = Format<'time'>;
/** Validates an ISO 8601 duration string (`Format<'duration'>`). */
export type Duration = Format<'duration'>;
/** Validates a 24-hex-character MongoDB ObjectId string (`Format<'objectId'>`). */
export type ObjectId = Format<'objectId'>;
/** Validates a 26-character Crockford Base32 ULID string (`Format<'ulid'>`). */
export type ULID = Format<'ulid'>;
/** Validates a CUID2 identifier string (`Format<'cuid2'>`). */
export type CUID2 = Format<'cuid2'>;
/** Validates a compact JWS/JWT three-segment token (`Format<'jwt'>`). */
export type JWT = Format<'jwt'>;
/** Validates a Semantic Versioning 2.0.0 string (`Format<'semver'>`). */
export type SemVer = Format<'semver'>;
/** Validates a URL-safe base64url-encoded string (`Format<'base64url'>`). */
export type Base64Url = Format<'base64url'>;
