# Changelog

All notable changes to the Ghana API documentation and implementation will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Optional second source for Bank of Ghana rates**: with `BOG_TABLE_FALLBACK=allratestoday`, `/exchange-rates/current` and `/exchange-rates/convert` read the same official Bank of Ghana buying and selling rates as JSON from https://allratestoday.com/api/open/central-bank/bog when the bank's page cannot be fetched (for example the certificate-chain error in #36), before trying the keyed ExchangeRate-API and Fixer providers. It is off by default and makes no request unless set. The copy has no NGN row, so NGN still needs the bank's page or a keyed provider. Rows are saved with provider `allratestoday`.

- **Why a service is failing, and which build is running (`/status`)**: each data service that is degraded or unhealthy now reports a `lastFailure` with a short, safe reason (for example `HTTP 502 from overpass-api.de` or `timeout after 10000ms contacting dev.kwayisi.org`), the time, and which dataset or city failed. The response also has a `build` block with the version, short commit, instance id, start time and uptime. Existing fields are unchanged.

### Fixed

- **Currency conversion from GHS**: converting from GHS to USD, EUR, GBP, CHF or CNY returned a result that was far too large, and GHS to JPY a result that was far too small. The Bank of Ghana sell rate (cedis per unit of the foreign currency) was multiplied instead of divided. For example, 100 GHS to USD returned about 1176 and now returns about 8.5, and 100 GHS to JPY returned about 7.4 and now returns about 1351.
- **Naira (NGN) rates**: the Bank of Ghana publishes the naira as naira per cedi (pair GHSNGN), but it was read as cedis per naira. NGN to GHS conversions and the NGN rate from `/exchange-rates/current` were therefore inverted. For example, 100 NGN returned about 11,700 GHS and now returns about 0.85 GHS, and 1 GHS is now about 116.6 NGN, not 0.0086. GHS to NGN was nearly right but used the wrong side of the bank's spread, so it is about 0.4% lower now (100 GHS: about 11,704 NGN before, about 11,660 after).
- The `rate` and `result` fields change for these pairs, so any client that worked around the old values must remove that workaround. Conversions from a foreign currency to GHS and between two foreign currencies (other than NGN) were already correct.
- **Naira (NGN) rate history**: GHS to NGN rows saved by the Bank of Ghana provider before the naira fix hold the inverse of the real rate (about 0.0086 instead of about 116), so `/exchange-rates/historical` and `/exchange-rates/NGN/trend` showed a jump of about 13,500 times where the fix took effect. The migration `20261119100000_correct_inverted_ngn_history` inverts those rows (any Bank of Ghana GHS to NGN row below 1; rows from other providers, other currencies and the reverse pair are not touched). Take a backup before applying it. Rates have 8 decimals and inverting twice at that precision restores the original value, so it can be undone with this statement, which only touches Bank of Ghana rows saved before the fix went live on 2026-11-18 18:58 UTC:

  ```sql
  UPDATE exchange_rate_history
  SET rate = ROUND(1 / rate, 8)
  WHERE "baseCurrency" = 'GHS' AND "targetCurrency" = 'NGN'
    AND provider = 'bank-of-ghana' AND rate > 1
    AND "sourceTimestamp" < '2026-11-18 18:58:00';
  ```
- **Error responses**: a request body over the size limit now returns 413 Payload Too Large (it returned 500), an unsupported charset returns 415, and every error body has an `error` field (the HTTP status text unless the error sets its own name). Unexpected 500 errors no longer return the internal error name and message; they return `Internal server error` and the details are logged on the server. The API docs now describe the real error format.
- **`/status` is cheap again**: every call counted and grouped about 457,000 rate history rows, which took 1 to 3 seconds and loaded the database, and the docs called it cheap. The education and exchange rate record counts are now kept in memory for 60 seconds, and calls that arrive while a count is running share it. A failed count is not kept. The database connection check, the build block and every service's health still run on each call. The counts can be up to a minute old.
- **`POST /exchange-rates/convert` rejects bad input**: a negative or zero `amount` returned a result (for example -5 USD gave -58.87 GHS), and an unsupported currency such as `XYZ` returned `503 RATE_PROVIDER_FAILED`, which looks like an outage. Both now return `400 Bad Request` with the reason. `from` and `to` must be one of GHS, USD, EUR, GBP, NGN, CHF, JPY or CNY (not case sensitive) and `amount` must be greater than zero. Clients that sent `0` or a negative amount must stop doing so.
- **`GET /education/schools` pagination**: `offset` was ignored, so every page returned the first schools, `limit` above 100 was silently cut to 100, and a bad value (`limit=abc`, `limit=-1`, `offset=-3`) was accepted (`limit=-1` returned the last school). `offset` now works. `limit` must be a whole number from 1 to 100 and `offset` a whole number from 0 (and no larger than 9007199254740991), and anything else returns `400 Bad Request` with the reason, the same rule `/education/schools/search` already had. Schools with the same grade and name are now ordered by id, so pages do not repeat or skip a school. Clients that asked for more than 100 schools must page instead.
- **Addresses**: `GET /addresses/lookup` accepted any latitude and longitude (`lat=95` and `lng=-190` returned an empty address with `200`, and an empty value counted as 0). `lat` must now be from -90 to 90 and `lng` from -180 to 180, and anything else returns `400 Bad Request`. `digitalCode` was always an empty string in `/addresses/lookup` and `/addresses/search` even when the code was in the result (for example `...Greater Accra Region, GD-110-6313, Ghana`). It is now filled from the address text or postal code when a code is there, and stays empty when there is none. The address text is not changed.
- **Transport input errors are 400, not 503**: `GET /transport/nearby-stops`, `/transport/route-calculation` and `/transport/travel-cost` caught every error and answered `503`, so a bad request looked like an outage. A negative or blank `radius`, an unknown route `mode`, a negative `distance`, an unknown travel `mode`, a `fuel_efficiency` of 0 or less, a latitude or longitude out of range, and coordinates outside Ghana in `route-calculation` now return `400 Bad Request` with the reason. `/travel-cost` checks its input before it looks up fuel prices, so a fuel price outage no longer hides a bad request. `mode` in `/travel-cost` is not case sensitive. `radius` stays optional (default 1000).
- **Place name lookups tell an outage from an unknown place**: `GET /transport/directions` with a place name returned `404` when every geocoder was down, as if the place did not exist. It now returns `503` when no geocoder could answer, and `404` only when a geocoder answered and knew no such place.
- **Stocks and banking reject bad input before they load data**: a bad `sortBy` or `sortOrder`, or a reversed price or market cap range, on `GET /stock-market/search`, and a bad `radius`, `limit` or coordinate on `GET /banking/nearby`, were only noticed after the data was loaded. When the data source was down they came back as `503`, which looks like an outage. They now return `400 Bad Request` with the reason. `sortBy` must be one of price, change, changePercent, volume, marketCap, symbol or name, `sortOrder` asc or desc, and a minimum may not be greater than its maximum. On `/banking/nearby`, `radius` must be from 0.1 to 50 and `limit` from 1 to 100; a larger value was silently cut to the maximum and is now rejected, as `/banking/search` already did. `lat` and `lng` are range-checked on `/banking/search` as well, and a blank value no longer counts as 0.
- **OpenAPI document matches the API**: 14 operations had no documented success response (for example `GET /status`, `POST /exchange-rates/convert`, `GET /crypto`, `GET /education/schools/statistics`); each now documents its response schema. `GET /transport/directions` documents the real `{ success, data }` envelope instead of the bare route object. The optional school fields (`nickname`, `email`, `phone`, `website`, `boxAddress`, and the other optional fields) are marked nullable, because the API returns `null` for them. The `type` filter of `GET /transport/stops` lists `bus_stop`, `stop_position`, `platform` and `station`, the values it accepts; `halt` and `tram_stop` were listed but rejected. The stop `type` in responses is no longer shown as a closed list, because OpenStreetMap can return other values.
- **Contributing docs**: the setup steps now work from a fresh clone. The docs add a local PostgreSQL step, create `backend/.env.example` (the old step copied a file that did not exist), and explain how to open a pull request from a fork. The allowed commit and PR scopes are listed. The repository root now has `CONTRIBUTING.md` and `SECURITY.md`.
- **Upstream error text no longer reaches clients**: when every exchange rate provider fails, `/exchange-rates/current` and `/exchange-rates/convert` returned `503` with the providers' own error messages joined together (which can include hostnames, ports and URLs). They now return `Exchange rates are temporarily unavailable. Please try again later.` with the same `RATE_PROVIDER_FAILED` code. The stock endpoints no longer put the Ghana Stock Exchange client's error text in their messages either. The real error is logged on the server (exchange rate failures do not appear in `/status`) and, for the stock endpoints, is still kept as the cause that feeds `/status` `lastFailure`.

### Changed

- **One implementation of the `/status` `lastFailure` report**: the code that builds a failure report and picks the newest one was copied in five services (stock market, banking, crypto, fuel prices and the status endpoint itself). It now lives in one place, so a change to the wording or the rules applies everywhere. The `/status` response is unchanged.

<details>
<summary><strong>🗺️ [0.5.5] - 2026-01-XX</strong> - Enhanced Address Service with OpenRouteService Integration</summary>

### Added

- **OpenRouteService Geocode Integration**

  - Integrated OpenRouteService (ORS) Geocode Autocomplete API alongside Nominatim for enhanced address search
  - Added OpenRouteService reverse geocoding support for improved coordinate-to-address resolution
  - Parallel processing of both Nominatim and OpenRouteService for comprehensive results
  - Smart deduplication algorithm to remove duplicate addresses based on coordinates and address text

- **Enhanced Address Search**

  - `searchAddresses()` now combines results from both Nominatim and OpenRouteService
  - Improved coverage and accuracy for Ghana locations
  - Results filtered to Ghana using `boundary.country=GH` parameter

- **Enhanced Reverse Geocoding**

  - `lookupByCoordinates()` now uses both Nominatim and OpenRouteService reverse geocoding
  - Returns best result from combined sources
  - Graceful fallback if one provider fails

- **Logging & Monitoring**
  - Added Logger for better debugging and monitoring of address service operations
  - Enhanced error tracking for provider failures

### Changed

- **Address Service Architecture**

  - Refactored address search into separate private methods: `searchWithNominatim()` and `searchWithOpenRouteService()`
  - Refactored reverse geocoding into separate private methods: `lookupWithNominatim()` and `lookupCoordinatesWithOpenRouteService()`
  - Added `deduplicateAddresses()` method for removing duplicate results
  - Enhanced error handling to ensure one provider failure doesn't break the service

- **Configuration**

  - Updated environment variable name from `OPENROUTESERVICE_API_KEY` to `OPEN_ROUTE_API_KEY` for consistency
  - Service gracefully falls back to Nominatim-only if OpenRouteService API key is not configured

- Bumped backend version to **0.5.5** and docs version to **0.5.5**

### Technical Implementation

- **Multi-Provider Architecture**

  - Uses `Promise.allSettled()` for parallel provider requests
  - Combines results from both providers before deduplication
  - Caches combined results for 24 hours
  - Robust error handling ensures service availability even if one provider fails

- **API Endpoints Used**
  - OpenRouteService Autocomplete: `https://api.openrouteservice.org/geocode/autocomplete`
  - OpenRouteService Reverse: `https://api.openrouteservice.org/geocode/reverse`

### Benefits

- **Better Coverage**: More comprehensive address results by combining two data sources
- **Improved Accuracy**: Multiple sources provide better address resolution
- **Resilience**: Service continues to work even if one provider is unavailable
- **Performance**: Parallel requests ensure fast response times
- **No Breaking Changes**: Existing API contracts remain unchanged

</details>

<details>
<summary><strong>🔧 [0.5.4] - 2026-01-17</strong> - Workflow Fixes & API Status Endpoint</summary>

### Added

- **API Status Endpoint** (`GET /status`)

  - Comprehensive health check endpoint with database connectivity testing
  - Module-level statistics (education, exchange rates, locations, banking, stock market, business verification)
  - Service health status tracking (healthy/degraded/unhealthy)
  - Overall system health assessment
  - Statistics include total records, last updated timestamps, and provider-specific data

- **Local Commit Validation Script**
  - Added `scripts/test-commit-validation.sh` for local commit message validation
  - Allows testing commit messages before pushing to GitHub
  - Mirrors GitHub Actions workflow validation logic

### Fixed

- **GitHub Actions Commit Validation Workflow**

  - Fixed default branch detection to dynamically detect `main` or `master` instead of hardcoding
  - Added branch fetching before comparison to prevent "unknown revision" errors
  - Improved error handling with fallbacks for git commands
  - Enhanced edge case handling for empty commit lists, force pushes, and new branches
  - Fixed subshell variable scope issues in commit processing loop
  - Added graceful handling when no commits are found to validate

- **Test Suite**
  - Fixed failing test in `app.controller.spec.ts` by adding `PrismaService` mock
  - Improved test setup with proper dependency injection mocking

### Changed

- **Exchange Rate Calculation**

  - Updated GHS to foreign currency rate calculation in Bank of Ghana provider
  - Modified rate calculation logic for improved accuracy

- **Code Quality**

  - Changed `let` to `const` for immutable variables in stock market provider
  - Improved code consistency and best practices

- Bumped backend version to **0.5.4** and docs version to **0.5.4**

### Technical Implementation

- **Status Endpoint Architecture**

  - Database health check with `$queryRaw` connectivity testing
  - Module statistics collection from Prisma models
  - Service status determination based on database health and module availability
  - Comprehensive error handling and logging

- **Workflow Improvements**
  - Dynamic default branch detection using `github.event.repository.default_branch`
  - Fallback strategies for branch comparison when default branch unavailable
  - Enhanced logging for debugging workflow issues
  - Better error messages and validation feedback

</details>

<details>
<summary><strong>🗺️ [0.5.3] - 2026-01-16</strong> - Route Calculation OSM Integration</summary>

### Changed

- **Route Calculation Service**

  - Updated route calculation endpoint to use OpenRouteService (OSM-based routing) as the primary provider
  - Route calculation now leverages OpenStreetMap data for routing calculations
  - Improved alignment with open-source routing infrastructure

- Bumped backend version to **0.5.3** and docs version to **0.5.3**

### Technical Implementation

- Modified `routing.service.ts` to use OpenRouteService for route calculation endpoint
- OpenRouteService provides routing based on OpenStreetMap data
- Route directions endpoint continues to use multi-provider fallback (OpenRouteService, HERE, GraphHopper)

</details>

<details>
<summary><strong>📚 [0.5.2] - 2026-01-12</strong> - API Documentation Updates</summary>

### Changed

- **API Documentation**

  - Updated all API base URLs to include `/api` in the path structure
  - Standardized endpoint URLs to use `https://api.ghana-api.dev/api/v1/...` format
  - Updated documentation across all API modules (locations, exchange-rates, stock-market, transport, addresses, banking)
  - Updated README.md and all documentation examples to reflect correct API base URLs
  - Ensured consistency with backend global prefix configuration (`api/v1`)

- Bumped backend version to **0.5.2**, frontend version to **0.5.2**, and docs version to **0.5.2**

### Documentation

- Updated `docs/docs/api/locations.md` with corrected API base URLs
- Updated `docs/docs/api/exchange-rates.md` with corrected API base URLs
- Updated `docs/docs/api/stock-market.md` with corrected API base URLs
- Updated `docs/docs/api/transport.md` with corrected API base URLs
- Updated `docs/docs/api/addresses.md` with corrected API base URLs
- Updated `docs/docs/api/banking.md` with corrected API base URLs
- Updated `docs/docs/api/overview.md` with corrected API base URLs
- Updated `README.md` with corrected API base URLs and version badge
- Updated `docs/src/pages/index.tsx` with version number

</details>

<details>
<summary><strong>💱 [0.5.1] - 2025-11-14</strong> - Exchange Rate History Tracking</summary>

### Added

- **Exchange Rate History Database Schema**

  - Added `ExchangeRateHistory` model to Prisma schema with unique constraints and indexes
  - Created database migration for exchange rate history table
  - Unique constraint on `[baseCurrency, targetCurrency, sourceTimestamp, provider]`
  - Efficient indexing for historical queries

- **Historical Exchange Rates Endpoint**

  - Implemented `GET /exchange-rates/historical` endpoint with full functionality
  - Query historical rates by date range and currency
  - Automatic lazy-loading: fetches today's rates when missing from historical queries
  - Returns historical data from database with provider information

- **Automatic Rate Persistence**

  - All current rates automatically saved to database when fetched via `getCurrentRates()`
  - Enhanced cron job (every 30 minutes) to persist rates automatically
  - Duplicate prevention using unique constraints
  - `persistRates()` method for saving rate data

- **Database Infrastructure Improvements**

  - Refactored `PrismaService` to shared `common/database/` module
  - Created `DatabaseModule` for centralized database configuration
  - Updated modules to use shared PrismaService for consistency

- **Historical Data Import Scripts**

  - `import-bog-historical.ts` - Single command to convert CSV/JSON and upsert to database
  - `convert-bog-historical.ts` - Convert raw BoG data to required JSON format
  - `clear-exchange-rate-history.ts` - Clear exchange rate history with confirmation
  - `update-exchange-rates-from-data.ts` - Update database from JSON with date filtering

- **Enhanced Currency Support**

  - Added CHF (Swiss Franc), JPY (Japanese Yen), and CNY (Chinese Yuan) support
  - Updated currency lists throughout the service and documentation

- **Status Page**

  - New `/status` endpoint providing health checks and module statistics
  - Database connectivity monitoring
  - Service availability tracking
  - Record counts and last updated timestamps for all modules

- **Frontend Exchange Rate History Chart**
  - Interactive area chart displaying historical exchange rate trends
  - Configurable time range (2-6 months)
  - Rate reversal toggle (GHS/X ↔ X/GHS)
  - Statistics display (current rate, gain/loss, average, min/max)
  - Responsive design with gradient visualization

### Changed

- **Exchange Rates Service**

  - Enhanced `getHistoricalRates()` to query database instead of returning empty array
  - Added automatic today's rate fetching when missing from historical queries
  - Improved error handling and logging throughout the service
  - Updated `getCurrentRates()` to automatically persist rates to database
  - Enhanced scheduled cron job to persist rates every 30 minutes

- **API Documentation**

  - Updated exchange rates API documentation to reflect historical data availability
  - Changed historical rates status from "Coming Soon" to "Fully Implemented"
  - Added details about lazy-loading and automatic persistence
  - Updated supported currencies list to include CHF, JPY, CNY

- **Contribution Documentation**

  - Updated contributing guide with exchange rate history implementation details
  - Added information about database schema and import scripts
  - Documented lazy-loading and automatic persistence features

- Bumped backend version to **0.5.1** and docs version to **0.5.1**

### Documentation

- Updated `docs/docs/api/exchange-rates.md` with full historical rates implementation
- Updated `docs/docs/contributing/exchange-rates.md` with new features and scripts
- Updated `docs/docs/api/overview.md` to mark historical data as Live
- Updated `docs/docs/intro.md` with historical rates example and version bump
- Added comprehensive examples for historical data queries

</details>

<details>
<summary><strong>🎓 [0.5.0] - 2025-11-11</strong> - Education Data Platform</summary>

### Added

- **Education Module** with eight REST endpoints, caching, Prisma-backed filters, and statistics
- **GES Data Pipeline** that downloads SHS/TVET and Double Track PDFs, parses them, and seeds PostgreSQL via Prisma
- **Comprehensive API Docs** including category/grade tables, data pipeline guidance, and use-case examples
- **Education Contribution Guide** covering architecture, testing, and roadmap ideas

### Changed

- Updated docs homepage, intro, and API overview to highlight the Education service
- Added Education to implementation status tables and feature grids
- Bumped documentation version to **0.5.0**

</details>

<details>
<summary><strong>📈 [0.4.0] - 2025-09-24</strong> - Stock Market Data Integration</summary>

### Added

- **Real-time Ghana Stock Exchange (GSE) Data Integration**

  - Live data integration with external GSE API (https://dev.kwayisi.org/apis/gse)
  - 7 comprehensive REST endpoints for stock market operations
  - Real-time stock prices, market data, and trading information
  - All 30+ GSE-listed companies with detailed company profiles
  - Sector performance analysis across 13+ sectors (Financials, Basic Materials, Industrial, etc.)
  - Market summary with GSE Composite index and market statistics
  - Advanced search and filtering capabilities (price range, sector, volume, market cap)
  - Company information including address, contact details, financial metrics
  - Performance-optimized caching with 5-minute TTL during market hours
  - Scheduled cache updates every 5 minutes during GSE trading hours
  - Market hours detection (Monday-Friday, 10:00 AM - 3:00 PM Ghana Time)
  - Comprehensive error handling with retry logic and exponential backoff
  - HTTP client integration with timeout and connection management

- **GSE API Provider Architecture**

  - Robust external API integration with automatic retries (3 attempts)
  - Rate limiting protection and 429 error handling
  - Data transformation and mapping from external GSE format
  - Market status calculation and timezone handling for Africa/Accra
  - Estimated financial metrics (PE ratio, dividend yield) when not available
  - Company profile enrichment with detailed business information
  - Stock status determination (OPEN/CLOSED based on trading volume)

- **Enhanced Testing & Documentation**

  - Complete unit test coverage for service and controller layers (19 tests)
  - Integration tests for real GSE API connectivity
  - Mock provider implementation for reliable testing
  - Comprehensive API documentation with 400+ line stock-market.md guide
  - Swagger/OpenAPI integration with detailed endpoint documentation
  - Real-world examples with actual GSE stock symbols (ACCESS, GCB, etc.)
  - Performance testing and error scenario coverage

- **API Endpoints Added**
  - `GET /stock-market/search` - Advanced stock search with filtering
  - `GET /stock-market/stock/{symbol}` - Individual stock details
  - `GET /stock-market/market-summary` - Market overview and indices
  - `GET /stock-market/sectors` - Available sector list
  - `GET /stock-market/sectors/{sector}` - Stocks by sector
  - `GET /stock-market/sector-performance` - Sector analytics
  - `GET /stock-market/all` - Complete stock listing

### Changed

- **Documentation Updates**

  - Homepage now showcases 30+ API endpoints across 6 core services
  - Updated intro.md with stock market examples and real-time data features
  - Enhanced API overview with live GSE data source attribution
  - Added stock market section to quick start guide
  - Updated sidebars navigation with stock market documentation

- **Architecture Improvements**
  - HttpModule integration for external API calls
  - Enhanced caching strategy with separate cache keys for different data types
  - Improved error handling with service-specific exception handling
  - TypeScript interface updates for market indices and status

### Fixed

- Interface compatibility issues between mock and real API providers
- Market status calculation for Ghana timezone
- Data type handling for null/undefined financial metrics
- Test suite compatibility with new provider architecture

</details>

<details>
<summary><strong>🏦 [0.3.0] - 2025-09-24</strong> - Banking & ATM Locator</summary>

### Added

- **Banking & ATM Locator Services**

  - Complete banking module with comprehensive bank and ATM location services
  - Support for location-based search with radius filtering and distance calculation
  - Text search capabilities for banks by name, code, address, or city
  - Integration with OpenStreetMap Overpass API for real-time banking facility data
  - Fallback static directory for reliable service availability
  - Smart data deduplication and validation for accurate results
  - Multiple search endpoints: search, banks, ATMs, nearby, by region, by city
  - Support for both bank branches and ATM-only locations
  - Comprehensive test coverage with 18 test cases ensuring reliability
  - RESTful API design following project conventions
  - Swagger/OpenAPI documentation integration
  - Distance-based sorting for location searches
  - Ghana-specific coordinate validation and region mapping
  - Full TypeScript support with proper DTOs and entities

- **Enhanced API Documentation**

  - Added Banking & ATM Locator tag to Swagger documentation
  - Comprehensive API examples and responses for all banking endpoints
  - Updated main README with banking service examples and usage

- **Version Updates**

  - Updated backend version to 0.3.0
  - Updated frontend version to 0.3.0
  - Updated docs version to 0.3.0
  - Updated version badges across all documentation

### Technical Implementation

- **Banking Module Architecture**

  - BankingController with 6 endpoints for comprehensive search functionality
  - BankingService with business logic and data processing
  - BankDataProviderService for external data integration and caching
  - Proper entity definitions for Bank and ATMLocation interfaces
  - Input validation with class-validator decorators
  - Comprehensive error handling and user-friendly responses
  - 24-hour data caching for performance optimization

- **Testing & Quality Assurance**
  - Complete test coverage for banking controller and service
  - All 137 tests passing including new banking functionality
  - ESLint compliance across all new code
  - TypeScript strict mode compatibility

</details>

<details>
<summary><strong>🧪 [0.2.3] - 2025-09-23</strong> - Comprehensive Test Suite & Bug Fixes</summary>

### Added

- **Comprehensive Test Coverage**

  - Complete test suites for all API modules with 119 passing tests across 10 test suites
  - Transport Service tests with 18 comprehensive scenarios covering routing, geocoding, and fuel price integration
  - Transport Controller tests with 13 detailed test cases for all endpoints and error conditions
  - Locations Service tests with 14 test cases for Ghana's administrative divisions and data accuracy
  - Locations Controller tests with 11 test cases for regional and district endpoint validation
  - Addresses Service tests with 15 test cases for digital code validation and geocoding
  - Addresses Controller tests with comprehensive endpoint testing
  - Exchange Rates Service tests with 13 test cases for currency conversion and provider fallback
  - Exchange Rates Controller tests with endpoint validation and error handling
  - App Controller tests with proper Ghana API branding validation

- **Enhanced Test Infrastructure**

  - Proper dependency injection mocking for all services to avoid external API calls during testing
  - Systematic test data alignment with actual Ghana administrative data structure
  - Comprehensive error handling and edge case testing across all modules
  - Integration test setup for fuel price service with real-world scenario testing

- **Data Accuracy Improvements**
  - Fixed Ghana region code mappings (ASH → ASR for Ashanti Region)
  - Corrected district naming conventions to match actual administrative data
  - Updated test expectations to align with real Ghana geographical data
  - Enhanced digital code extraction for Ghana postal addresses

### Fixed

- **Critical Exchange Rates Caching Bug**

  - Fixed caching logic where failed results were being cached before success validation
  - Restructured `getCurrentRates()` method to only cache successful exchange rate data
  - Fixed `convertCurrency()` method caching to prevent caching of failed conversion attempts
  - Improved error handling flow to check success before caching operations
  - Enhanced data integrity by ensuring only valid exchange rate data is stored in cache

- **Test Suite Stability Issues**

  - Resolved dependency injection failures in Transport Service tests with proper service mocking
  - Fixed App Controller missing method issues and restored welcome message functionality
  - Corrected import path resolution for exchange rates modules (absolute vs relative imports)
  - Fixed TypeScript compilation errors in test files with proper enum imports
  - Resolved data accuracy mismatches between test expectations and actual API responses

- **Build and Compilation Issues**
  - Fixed missing `RouteProfile` imports in transport controller test files
  - Corrected string literals to use proper enum values for route profiles
  - Resolved module resolution issues across test files
  - Fixed TypeScript strict typing issues in test implementations

### Enhanced

- **Test Quality & Coverage**

  - Achieved 100% test success rate with systematic test corrections
  - Enhanced test isolation with proper mocking strategies to avoid external dependencies
  - Improved test data accuracy to reflect real Ghana administrative and geographical data
  - Added comprehensive error scenario testing for all API endpoints

- **Code Quality & Reliability**
  - Improved error handling patterns across exchange rates service
  - Enhanced caching logic to ensure data integrity and prevent corruption
  - Better separation of concerns in test architecture with proper dependency injection
  - Systematic code review and bug fixing across all modules

### Technical Implementation

- **Test Architecture Improvements**

  - Implemented comprehensive mocking strategy for external services (geocoding, routing, fuel prices)
  - Enhanced test data management with realistic Ghana-specific test cases
  - Improved test isolation to prevent cross-test contamination and external API dependencies
  - Added proper TypeScript typing and enum usage across all test files

- **Bug Resolution Process**

  - Systematic identification and correction of caching logic flaws in exchange rates service
  - Data-driven test corrections using actual Ghana administrative data from regions.json
  - Import path standardization across modules for consistent build behavior
  - Comprehensive validation of test expectations against actual service implementations

- **Performance & Reliability**
  - Optimized test execution time by eliminating external API calls during testing
  - Enhanced cache integrity in exchange rates service to prevent data corruption
  - Improved error propagation and handling across all service layers
  - Better resource management in test environment with proper cleanup procedures

</details>

<details>
<summary><strong>⛽ [0.2.2] - 2025-09-23</strong> - Enhanced Fuel Price API with Multiple Sources</summary>

### Added

- **Multiple Fuel Price Data Sources**

  - Added National Petroleum Authority (NPA) as primary fuel price source with web scraping of official press releases
  - Added Citi News Room as secondary fallback source for fuel price data
  - Added Joy Online as tertiary fallback source for comprehensive coverage
  - Added GhanaWeb as quaternary fallback source for maximum reliability
  - Existing CediRates.com integration moved to secondary priority position

- **Improved Fuel Price Accuracy & Reliability**

  - Enhanced fuel price validation with configurable price range validation (GHS 5-50 for petrol/diesel, GHS 3-30 for LPG)
  - Added intelligent content filtering using fuel-related search terms for better data extraction
  - Implemented comprehensive regex patterns for price extraction across different source formats
  - Added robust error handling and graceful fallback between multiple data sources

- **Smart Caching & Performance**
  - Enhanced cache TTL calculation to expire fuel prices at 11:59 PM daily for fresh morning data
  - Implemented shorter cache TTL (1 hour) for failed requests to allow retry without overwhelming sources
  - Added detailed logging for fuel price source success/failure tracking and debugging

### Enhanced

- **Fuel Price Service Architecture**
  - Refactored service to use priority-based source selection: NPA → CediRates → Citi News → Joy Online → GhanaWeb
  - Added standardized price validation and data quality checks across all sources
  - Improved error handling with detailed error messages and source attribution
  - Enhanced data parsing with robust text extraction and price validation

### Technical Implementation

- **Source Integration**

  - NPA integration: Scrapes official government press releases for authoritative fuel price announcements
  - CediRates integration: Averages prices from major oil companies (Shell, Goil, Total, Star Oil, TotalEnergies)
  - News source integrations: Extract fuel prices from recent articles using content analysis
  - Price validation: Ensures all prices are within realistic ranges and properly formatted

- **Data Quality & Validation**
  - Added `isValidPrice()` method for individual fuel type validation
  - Enhanced `isValidFuelPriceData()` method for comprehensive data validation
  - Added `containsFuelPriceTerms()` for intelligent content filtering
  - Implemented consistent price rounding to 2 decimal places across all sources

</details>

<details>
<summary><strong>📋 [0.2.1] - 2025-09-06</strong> - Validation Workflows & Release Management</summary>

### Added

- **Comprehensive Validation Workflows Documentation**

  - Complete guide to branch naming conventions with valid patterns and examples
  - Pull request validation requirements including title format, description standards, and commit message validation
  - Commit message validation using conventional commits format with detailed examples and troubleshooting
  - Automated validation feedback system documentation with success and failure scenarios

- **Release Management Documentation**

  - Semantic versioning guide with clear examples for patch, minor, major, and prerelease versions
  - Two-approach release system: automated version bump workflow and manual version updates
  - Step-by-step GitHub UI and CLI instructions for creating releases
  - Comprehensive release automation process documentation including build, test, and artifact generation

- **Quick Reference Guide for Contributors**

  - Handy cheat sheet for validation requirements and common commands
  - Quick fixes for common validation errors
  - Validation checklist for PR submissions
  - Essential commands for development, testing, and release management

- **Enhanced Contributing Documentation**
  - Updated project structure to include GitHub workflows
  - Added quality standards section highlighting validation workflows
  - Integrated validation and release management into contribution workflow
  - Added proper cross-references between documentation sections

### Technical Implementation

- **GitHub Actions Workflow Fixes**

  - Fixed branch name detection for pull request events using `github.head_ref` instead of `github.ref_name`
  - Added proper permissions (`statuses: write`, `pull-requests: write`) to validation workflows
  - Enhanced error handling and validation feedback in commit message validation
  - Improved comment generation using environment variables for safe character handling

- **Documentation Infrastructure**
  - Updated Docusaurus sidebar configuration to include new documentation pages
  - Added proper anchor links and cross-references throughout documentation
  - Implemented consistent documentation structure following existing patterns
  - Validated documentation build process and fixed broken links

### Fixed

- **Workflow Issues**

  - Resolved branch validation failures for pull request events
  - Fixed commit validation workflow permissions for status creation
  - Corrected PR body escaping issues for special characters and markdown
  - Fixed multiline string handling in GitHub Actions comments

- **Documentation Issues**
  - Fixed broken anchor links in contributing documentation
  - Corrected table formatting inconsistencies across documentation pages
  - Resolved Docusaurus build warnings and validation errors

### Documentation Structure

The documentation now includes a comprehensive contributing section:

```
Contributing/
├── Overview                    # Main contributing guide with setup and workflow
├── Quick Reference            # Handy cheat sheet for validation and releases
├── Validation Workflows       # Detailed guide for branch, PR, and commit validation
├── Release Management         # Complete release and version management guide
└── Feature-specific guides... # Existing feature contribution documentation
```

</details>

<details>
<summary><strong>🚀 [0.2.0] - 2025-08-28</strong> - Transport & Logistics API</summary>

### Added

- **Transport & Logistics API**

  - Transport stops lookup (`GET /transport/stops`) - Get bus stops, stations, and transport hubs by city
  - Nearby transport services (`GET /transport/nearby-stops`) - Find transport stops within specified radius
  - Route calculation (`GET /transport/route-calculation`) - Optimal routing between locations with multiple transport modes
  - Route directions (`GET /transport/directions`) - Detailed turn-by-turn navigation with geocoding support
  - Travel cost estimation (`GET /transport/travel-cost`) - Fuel costs and fare calculations for different transport modes
  - Fuel prices (`GET /transport/fuel-prices`) - Current petrol, diesel, and LPG prices from official Ghana sources

- **Enhanced Geographic Coverage**

  - Support for major Ghanaian cities: Accra, Kumasi, Tamale, Takoradi
  - Ghana boundary validation for all coordinate inputs (4.5°N to 11.5°N, 3.5°W to 1.5°E)
  - Multi-modal transport support (driving, walking, cycling, public transport)

- **Advanced Routing Features**

  - Multiple provider support with automatic failover (OpenRouteService, HERE Maps, GraphHopper)
  - Geocoding services integration (Nominatim, Overpass API)
  - Real-time fuel price integration from National Petroleum Authority
  - Intelligent caching for performance optimization

- **Comprehensive Documentation**
  - Complete transport API documentation with examples
  - Contributing guide for transport features
  - Technical architecture documentation
  - Performance requirements and best practices

### Technical Implementation

- **Multi-Provider Architecture**

  - Fallback routing system with graceful degradation
  - External API integration with error handling
  - Redis caching for performance optimization
  - Input validation and boundary checking

- **Data Sources Integration**
  - OpenStreetMap and Overpass API for transport stops
  - GTFS feeds for public transport data
  - National Petroleum Authority for fuel prices
  - Multiple routing engines for reliability

### Documentation Enhancements

- Updated API overview with transport features
- Enhanced quick start guide with transport examples
- Updated implementation status tracking
- Comprehensive contributing guidelines for transport module

</details>

<details>
<summary><strong>🎉 [0.1.0] - 2025-08-18</strong> - Initial Release - Core API Services</summary>

### Added

- **Address Services API**

  - Address search functionality (`GET /addresses/search`)
  - Reverse geocoding capabilities (`GET /addresses/lookup`)
  - Comprehensive request/response examples
  - Error handling documentation
  - JavaScript and cURL code examples

- **Exchange Rates API**

  - Current exchange rates endpoint (`GET /exchange-rates/current`)
  - Currency conversion functionality (`POST /exchange-rates/convert`)
  - Supported currencies documentation (USD, EUR, GBP, NGN)
  - Currency limitations and rationale
  - Multi-currency conversion examples

- **Location Data API**

  - Regional data for all 16 Ghanaian regions (`GET /locations/regions`)
  - District information and administrative hierarchy (`GET /locations/districts/:regionId`)
  - Complete endpoint documentation
  - Data structure examples

- **API Documentation Platform**

  - Docusaurus static site generator
  - Custom Ghanaian theme with flag colors (red, yellow, green)
  - Responsive design and navigation
  - Search functionality
  - Professional documentation layout

- **Implementation Status Documentation**
  - Clear status indicators for all API endpoints
  - Implementation status table in overview
  - Status badges (✅ Live, ⏳ Coming Soon) throughout documentation
  - Comprehensive implementation status tracking

### Technical Implementation

- **Backend API Structure**

  - NestJS-based REST API
  - Swagger/OpenAPI documentation
  - DTO validation and error handling
  - Service layer architecture
  - Controller endpoint definitions

- **Documentation Features**
  - Base URL and endpoint structure documentation
  - HTTP methods and status codes
  - Response format standardization
  - Error handling patterns
  - Usage examples and best practices

### Design & Branding

- **Visual Identity**

  - Ghanaian flag color scheme (red, yellow, green)
  - Custom logo with Adinkra symbols
  - Professional documentation layout
  - Consistent branding across all pages

- **User Experience**
  - Intuitive navigation structure
  - Clear section organization
  - Mobile-responsive design
  - Fast loading times
  - Accessibility considerations

</details>

---

<details>
<summary><strong>📊 Version Information</strong></summary>

### Current Version: 0.2.1

- **Status**: Production Ready
- **Release Date**: 2025-09-06
- **Features**: Core API functionality plus comprehensive transport & logistics services + validation workflows
- **Stability**: High - All documented features are fully implemented and tested

### Available Features in 0.2.1

#### Address Services

- ✅ Address search by keyword
- ✅ Reverse geocoding from coordinates

#### Exchange Rates

- ✅ Current exchange rates retrieval
- ✅ Currency conversion between supported currencies

#### Location Data

- ✅ Regional data for all Ghanaian regions
- ✅ District information for each region

#### Transport & Logistics

- ✅ Transport stops lookup for major cities
- ✅ Route planning with multiple transport modes
- ✅ Turn-by-turn navigation directions
- ✅ Travel cost estimation and fuel price data
- ✅ Nearby transport services search
- ✅ Multi-provider routing with automatic failover

#### Documentation & Development

- ✅ Complete API documentation with examples
- ✅ Implementation status tracking
- ✅ Professional Ghanaian-themed design
- ✅ Responsive and accessible interface
- ✅ Comprehensive contributing guidelines
- ✅ **NEW**: Validation workflows documentation
- ✅ **NEW**: Release management documentation
- ✅ **NEW**: Quick reference guide for contributors

#### Quality Assurance (NEW)

- ✅ Automated branch name validation
- ✅ Pull request validation workflows
- ✅ Commit message validation (conventional commits)
- ✅ Automated release management
- ✅ Version bump workflows

</details>

<details>
<summary><strong>🤝 Contributing</strong></summary>

When contributing to this project, please:

1. Update this changelog with your changes
2. Follow the existing format and structure
3. Include both technical and user-facing changes
4. Add appropriate version numbers for releases
5. Document breaking changes clearly

</details>

<details>
<summary><strong>🆘 Support</strong></summary>

For questions about changes or to report issues:

- Check this changelog for recent updates
- Review the implementation status documentation
- Contact the development team for clarification

</details>
