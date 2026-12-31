"""Standard field catalogue: what the vault can hold and how forms name it.

Each entry has a key, a human label, a ``sensitive`` flag (masked in
previews, stricter matching) and alias phrases the matcher compares with
form field names and tooltips. Some keys are *derived*: computed from
stored ones (e.g. ``city_state_zip``) unless the user stores an override.
"""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime
from typing import Protocol


@dataclass(frozen=True)
class FieldDef:
    key: str
    label: str
    sensitive: bool
    aliases: tuple[str, ...]
    derived: bool = False


def _f(key: str, label: str, aliases: tuple[str, ...], *, sensitive: bool = False,
       derived: bool = False) -> FieldDef:
    return FieldDef(key, label, sensitive, aliases, derived)


_DEFS: tuple[FieldDef, ...] = (
    _f("full_name", "Full name", ("name", "full name", "legal name", "full legal name",
                                  "applicant name", "printed name", "print name",
                                  "your name", "name of applicant", "insured name")),
    _f("first_name", "First name", ("first name", "given name", "fname", "first")),
    _f("middle_name", "Middle name", ("middle name",)),
    _f("middle_initial", "Middle initial", ("middle initial", "mi", "m i")),
    _f("last_name", "Last name", ("last name", "surname", "family name", "lname")),
    _f("date_of_birth", "Date of birth", ("date of birth", "dob", "birth date", "birthdate",
                                          "birthday")),
    _f("email", "Email", ("email", "email address")),
    _f("phone", "Phone", ("phone", "phone number", "telephone", "telephone number",
                          "daytime phone", "daytime phone number", "home phone",
                          "home phone number", "mobile", "mobile number", "cell phone")),
    _f("street_address", "Street address", ("address", "street address", "street",
                                            "number and street", "mailing address",
                                            "address line 1", "home street address")),
    _f("apt_unit", "Apt / unit", ("apt", "apartment", "unit", "suite", "apt number",
                                  "apartment number", "address line 2")),
    _f("city", "City", ("city", "town", "city or town")),
    _f("state", "State", ("state",)),
    _f("zip", "ZIP code", ("zip", "zip code", "postal code", "zipcode", "postcode")),
    _f("city_state_zip", "City, state, ZIP", ("city state zip", "city state zip code",
                                              "city town or post office state and zip code",
                                              "city state and zip code"), derived=True),
    _f("full_address", "Full address", ("full address", "home address", "residence address",
                                        "residential address", "current address"),
       derived=True),
    _f("business_name", "Business name", ("business name", "company name", "name of business",
                                          "trade name", "dba", "entity name",
                                          "legal business name")),
    _f("business_address", "Business address", ("business address", "company address",
                                                "business street address")),
    _f("ein", "Employer identification number", ("ein", "fein", "employer identification number",
                                                 "federal tax id", "tax id",
                                                 "federal employer identification number"),
       sensitive=True),
    _f("ssn", "Social security number", ("ssn", "social security number", "social security no",
                                         "ss number", "social security"), sensitive=True),
    _f("drivers_license", "Driver's license number", ("drivers license", "driver license",
                                                      "drivers license number",
                                                      "driver license number", "dl number"),
       sensitive=True),
    _f("employer", "Employer", ("employer", "employer name", "current employer",
                                "name of employer")),
    _f("job_title", "Job title", ("job title", "occupation", "position", "job")),
    _f("annual_income", "Annual income", ("annual income", "yearly income", "gross income",
                                          "annual salary", "income", "salary")),
    _f("vehicle_make_model", "Vehicle make and model", ("vehicle make model", "make and model",
                                                        "vehicle make and model",
                                                        "make model")),
    _f("vehicle_year", "Vehicle year", ("vehicle year", "model year", "year of vehicle")),
    _f("vin_last4", "VIN (last 4)", ("vin last 4", "last 4 vin", "vin last four",
                                     "last four of vin")),
    _f("signature_date", "Signature date", ("date", "date signed", "signature date",
                                            "todays date", "today date"), derived=True),
)

CATALOGUE: dict[str, FieldDef] = {d.key: d for d in _DEFS}
SENSITIVE_KEYS: frozenset[str] = frozenset(d.key for d in _DEFS if d.sensitive)


class ValueSource(Protocol):
    def get(self, key: str, default: str | None = None) -> str | None: ...


def local_today() -> date:
    """Today's date in the device's local time zone."""
    return datetime.now().astimezone().date()


def get_def(key: str) -> FieldDef | None:
    return CATALOGUE.get(key)


def label_for(key: str, source: object | None = None) -> str:
    """Label from the vault entry if it has one, else the catalogue, else the key."""
    info = getattr(source, "info", None)
    if callable(info):
        found = info(key)
        if found is not None:
            return found.label
    d = CATALOGUE.get(key)
    return d.label if d else key.replace("_", " ").capitalize()


def is_sensitive(key: str, source: object | None = None) -> bool:
    """Sensitive if the catalogue says so or the vault entry is marked sensitive."""
    d = CATALOGUE.get(key)
    if d is not None and d.sensitive:
        return True
    checker = getattr(source, "is_sensitive", None)
    return bool(callable(checker) and checker(key))


def _join(*parts: str | None, sep: str = " ") -> str:
    return sep.join(p.strip() for p in parts if p and p.strip())


def _derive(key: str, get: Callable[[str], str | None], today: date) -> str | None:
    if key == "full_name":
        name = _join(get("first_name"), get("middle_name") or get("middle_initial"),
                     get("last_name"))
        return name or None
    if key == "middle_initial":
        middle = get("middle_name")
        return middle.strip()[0].upper() if middle and middle.strip() else None
    if key == "city_state_zip":
        city, state, zip_ = get("city"), get("state"), get("zip")
        if not (city and state):
            return None
        return _join(f"{city.strip()}, {state.strip()}", zip_)
    if key == "full_address":
        street = get("street_address")
        csz = resolve_with(get, "city_state_zip", today)
        if not (street and csz):
            return None
        return _join(_join(street, get("apt_unit")), csz, sep=", ")
    if key == "signature_date":
        return today.strftime("%m/%d/%Y")
    return None


def resolve_with(get: Callable[[str], str | None], key: str, today: date) -> str | None:
    stored = get(key)
    if stored:
        return stored
    return _derive(key, get, today)


def resolve(source: ValueSource, key: str, today: date | None = None) -> str | None:
    """Stored value for ``key`` or, if absent, the derived value (or None)."""
    return resolve_with(lambda k: source.get(k), key, today or local_today())


def available_keys(source: object, today: date | None = None) -> list[str]:
    """Every catalogue or vault key that currently has a value."""
    keys = set(CATALOGUE)
    lister = getattr(source, "fields", None)
    if callable(lister):
        keys.update(lister())
    return sorted(k for k in keys if resolve(source, k, today))  # type: ignore[arg-type]
