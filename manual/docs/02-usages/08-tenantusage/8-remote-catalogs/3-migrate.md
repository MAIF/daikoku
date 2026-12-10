# Move an existing tenant to a catalog

A tenant built by hand can be moved under a catalog without recreating anything.

1. **Export.** In `Remote catalogs`, use **Export this tenant**. The zip is laid out for
   [team folders](./1-files.md#team-folders) named after the team: the entities of an
   `Organization` team go to `teams/<slug>/`, those of the `Personal` and `Admin` teams and the CMS
   pages stay at the root, always with one folder per kind and one YAML file per entity, in the
   envelope format:

   ```
   teams/weather/team/team-weather.yaml
   teams/weather/api/api-weather.yaml
   teams/weather/usage-plan/plan-weather-free.yaml
   teams/weather/api-documentation-page/page-weather-start.yaml
   teams/weather/keyring/keyring-weather.yaml
   teams/weather/api-subscription/subscription-weather.yaml
   cms-page/page-weather-home.yaml
   ```

   By default only the entities managed by no catalog are exported; tick the option to export
   everything. The admin API and the CMS API are never exported, nor their plans, their
   subscriptions and the API keys that only hold those: Daikoku creates them with each tenant.
   The files hold the credentials as stored (API keys, headers, testing
   credentials): keep them somewhere safe. The members of a team and the subscriber of a
   subscription are written by email, so the files also apply to another Daikoku: a member who has
   no account there gets one, while the subscriber of a subscription must already have one. The
   same export is available on the admin API:
   `GET /admin-api/remote-catalogs/_export?all=false`.

2. **Commit** the files in a repository. To keep the team folders, read them with **One folder per
   team** and **Folders named after the team**, and protect each folder with `CODEOWNERS` as shown
   in [team folders](./1-files.md#team-folders).

3. **Create the catalog** on that repository, with **Adopt existing entities** on, and `recursive` (or
   **One folder per team**) since the files are in subfolders.

4. **Test.** The dry run must report the entities as `updated` and no error. An entity described in
   the files but already tagged by another catalog is refused: never taken over.

5. **Deploy.** Every entity is now tagged with the catalog.

6. **Turn Adopt existing entities off.** From now on, an untagged entity described in the files is
   refused again, which protects the entities created by hand afterwards.
