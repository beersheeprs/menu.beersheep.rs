// @ts-check
/** @typedef {import('./types').Beer} Beer */
/** @typedef {import('./types').BeerSection} BeerSection */
/** @typedef {import('./types').DrinkSection} DrinkSection */
/** @typedef {import('./types').DrinkItem} DrinkItem */
/** @typedef {import('./types').LocalizedBirthday} LocalizedBirthday */
/** @typedef {import('./types').T} T */
/** @typedef {import('./types').Localize} Localize */
/** A schema.org node: plain JSON */
/** @typedef {Record<string, any>} JsonLd */

// Beersheep Beer Store: a shop, not a bar — products in an offer catalog, no menu.
// Opening hours are intentionally left out.
/**
 * @param {BeerSection[]} sections
 * @param {T} t
 * @param {string} base
 * @param {Localize} localize
 * @returns {JsonLd[]}
 */
function storeLdJson(sections, t, base, localize) {
    const pageUrl = `https://menu.beersheep.rs${base}/store/`;
    /** @type {JsonLd} */
    const store = {
        "@context": "https://schema.org",
        "@type": "LiquorStore",
        "@id": "#beersheep-beer-store",
        "name": "Beersheep Beer Store",
        "url": pageUrl,
        "description": t('ld.storeDescription'),
        "logo": "https://menu.beersheep.rs/logo.png",
        "image": "https://menu.beersheep.rs/logo.png",
        "telephone": "+38163301415",
        "areaServed": { "@type": "City", "name": "Belgrade" },
        "address": {
            "@type": "PostalAddress",
            "streetAddress": "Balkanska 21",
            "addressLocality": "Belgrade",
            "addressCountry": "RS"
        },
        "geo": {
            "@type": "GeoCoordinates",
            "latitude": "44.8111801",
            "longitude": "20.4603043"
        },
        "sameAs": [
            "https://t.me/Beersheep",
            "https://www.instagram.com/beersheep_/",
            "https://www.facebook.com/BeerSheep1/"
        ]
    };

    if (sections.length > 0) {
        store.hasOfferCatalog = {
            "@type": "OfferCatalog",
            "name": t('ld.storeCatalogName'),
            "itemListElement": sections.map(section => ({
                "@type": "OfferCatalog",
                "name": localize.country(section.name),
                "itemListElement": section.beers.map(beer => {
                    /** @type {JsonLd} */
                    const product = {
                        "@type": "Product",
                        "name": beer.name,
                        "category": beer.style
                    };
                    const description = localize.description(beer);
                    if (description) product.description = description;
                    if (beer.brewery) product.brand = { "@type": "Brand", "name": beer.brewery };
                    if (beer.abv != null) {
                        product.additionalProperty = [{ "@type": "PropertyValue", "name": "ABV", "value": `${beer.abv}%` }];
                    }
                    return { "@type": "Offer", "itemOffered": product };
                })
            }))
        };
    }

    const webSite = {
        "@context": "https://schema.org",
        "@type": "WebSite",
        "@id": "#website",
        "url": pageUrl,
        "inLanguage": t('meta.lang'),
        "name": "Beersheep Beer Store"
    };

    return [store, webSite];
}

/**
 * Garden drinks page: the bar with a Menu of the mapped drink sections (mapDrinkSections).
 * Whisky regions are nested MenuSections. A price with a volume (bottled soft drinks) or a
 * section serving size (spirits) gets a UnitPriceSpecification for that quantity; anything
 * else (tea, coffee) is a plain per-serving price. Item @ids use the section and position, since
 * names on /sr/ can be Cyrillic and would sanitize to nothing.
 * @param {DrinkSection[]} sections
 * @param {T} t
 * @returns {JsonLd}
 */
function drinksMenu(sections, t) {
    /** @type {(item: DrinkItem, idPrefix: string, servingMl: number | null) => JsonLd} */
    const menuItem = (item, idPrefix, servingMl) => {
        /** @type {JsonLd} */
        const offers = { "@type": "Offer", "priceCurrency": "RSD" };
        const quantified = item.prices.filter((p) => p.volume_ml || servingMl);
        if (quantified.length > 0) {
            offers.priceSpecification = item.prices.map(({ volume_ml, price }) => ({
                "@type": "UnitPriceSpecification",
                "price": price,
                "priceCurrency": "RSD",
                "referenceQuantity": { "@type": "QuantitativeValue", "value": (volume_ml || servingMl || 0) / 1000, "unitCode": "LTR" }
            }));
        } else if (item.prices.length > 0) {
            offers.price = item.prices[0].price;
        }
        /** @type {JsonLd} */
        const menuItem = { "@type": "MenuItem", "@id": idPrefix, "name": item.name, "offers": offers };
        if (item.note) menuItem.description = item.note;
        return menuItem;
    };
    return {
        "@type": "Menu",
        "@id": "#drinks-menu",
        "name": t('ld.drinksMenuName'),
        "description": t('ld.drinksMenuDesc'),
        "hasMenuSection": sections.map((section) => {
            const id = `#drinks-${section.name}`;
            /** @type {JsonLd} */
            const menuSection = { "@type": "MenuSection", "@id": id, "name": section.title };
            if (section.items.length > 0) {
                menuSection.hasMenuItem = section.items.map((item, i) => menuItem(item, `${id}-${i + 1}`, section.serving_ml));
            }
            if (section.groups.length > 0) {
                menuSection.hasMenuSection = section.groups.map((group, g) => ({
                    "@type": "MenuSection",
                    "@id": `${id}-group-${g + 1}`,
                    "name": group.title,
                    "hasMenuItem": group.items.map((item, i) => menuItem(item, `${id}-${g + 1}-${i + 1}`, section.serving_ml))
                }));
            }
            return menuSection;
        })
    };
}

/**
 * The page's JSON-LD blocks. `data` depends on pageType: taps → Beer[], bottles/store → BeerSection[],
 * drinks → DrinkSection[], birthday → LocalizedBirthday.
 * @param {any} data
 * @param {'taps' | 'bottles' | 'store' | 'drinks' | 'birthday'} pageType
 * @param {T} t
 * @param {string} base Locale or beta prefix ('' or '/sr')
 * @param {Localize} localize
 * @param {(name: string) => string} [ogHref] Site path of a link preview (content-hashed in the build)
 * @returns {JsonLd[]}
 */
module.exports = function (data, pageType, t, base, localize, ogHref = (name) => `/${name}`) {
    if (pageType === 'store') return storeLdJson(data, t, base, localize);

    const pageUrl = `https://menu.beersheep.rs${base}/`;

    /** @type {JsonLd} */
    const bar = {
        "@context": "https://schema.org",
        "@type": "BarOrPub",
        "@id": "#beersheep",
        "name": "Beersheep Garden",
        "url": pageUrl,
        "description": t('ld.barDescription'),
        "logo": "https://menu.beersheep.rs/logo.png",
        "image": "https://menu.beersheep.rs/logo.png",
        "telephone": "+38163301415",
        "priceRange": "$",
        "areaServed": { "@type": "City", "name": "Belgrade" },
        "address": {
            "@type": "PostalAddress",
            "streetAddress": "Kneginje Zorke 3",
            "addressLocality": "Belgrade",
            "postalCode": "11000",
            "addressCountry": "RS"
        },
        "hasMap": "https://maps.app.goo.gl/z2qo5YZfdFaiDu4n7",
        "sameAs": [
            "https://t.me/Beersheep",
            "https://www.instagram.com/beersheepgarden/",
            "https://www.facebook.com/BeerSheep1/"
        ],
        "openingHoursSpecification": [
            { "@type": "OpeningHoursSpecification", "dayOfWeek": ["Monday", "Tuesday", "Wednesday", "Thursday"], "opens": "16:00", "closes": "00:00" },
            { "@type": "OpeningHoursSpecification", "dayOfWeek": ["Friday", "Saturday"], "opens": "16:00", "closes": "01:00" },
            { "@type": "OpeningHoursSpecification", "dayOfWeek": "Sunday", "opens": "15:00", "closes": "23:00" }
        ],
        "geo": {
            "@type": "GeoCoordinates",
            "latitude": "44.8002398",
            "longitude": "20.4665677"
        }
    };

    /**
     * @param {Beer} beer
     * @param {string} idPrefix
     * @returns {JsonLd}
     */
    function makeMenuItem(beer, idPrefix) {
        const props = [];
        if (beer.abv != null) {
            props.push({ "@type": "PropertyValue", "name": "ABV", "value": `${beer.abv}%` });
        }
        if (beer.ibu != null) {
            props.push({ "@type": "PropertyValue", "name": "IBU", "value": String(beer.ibu) });
        }
        /** @type {JsonLd} */
        const offers = {
            "@type": "Offer",
            "priceCurrency": "RSD"
        };
        if (beer.prices && beer.prices.length > 0) {
            offers.priceSpecification = beer.prices.map(({ volume_ml, price }) => ({
                "@type": "UnitPriceSpecification",
                "price": price,
                "unitCode": "LTR",
                "referenceQuantity": { "@type": "QuantitativeValue", "value": volume_ml / 1000, "unitCode": "LTR" }
            }));
        }
        return {
            "@type": "MenuItem",
            "@id": `#${idPrefix}${beer.tap_num || beer.name.replace(/[^a-zA-Z0-9]/g, '')}`,
            "name": beer.name,
            "description": localize.description(beer),
            "additionalProperty": props,
            "offers": offers
        };
    }

    // Garden birthday: an Event at the bar (data: the localized plan from localizeBirthday)
    if (pageType === 'birthday') {
        /** @type {JsonLd} */
        const event = {
            "@context": "https://schema.org",
            "@type": "Event",
            "name": t('birthday.calendarTitle', data.vars),
            "description": t('birthday.desc', data.vars),
            "url": `https://menu.beersheep.rs${base}/bday/`,
            "image": [`https://menu.beersheep.rs${ogHref(`birthday-og${base === '/sr' ? '-sr' : ''}.png`)}`],
            "startDate": data.startIso,
            "eventStatus": "https://schema.org/EventScheduled",
            "eventAttendanceMode": "https://schema.org/OfflineEventAttendanceMode",
            "inLanguage": t('meta.lang'),
            "location": {
                "@type": "BarOrPub",
                "@id": bar["@id"],
                "name": bar.name,
                "address": bar.address,
                "geo": bar.geo,
                "hasMap": bar.hasMap
            },
            "organizer": { "@type": "Organization", "name": bar.name, "url": pageUrl }
        };
        if (data.endIso) event.endDate = data.endIso;
        if (data.music) event.performer = { "@type": "Person", "name": data.music };
        return [event];
    }

    if (pageType === 'drinks') {
        if (data.length > 0) bar.hasMenu = drinksMenu(data, t);
    } else if (pageType === 'bottles') {
        if (data.length > 0) {
            bar.servesCuisine = ["Beer"];
            bar.hasMenu = {
                "@type": "Menu",
                "@id": "#menu",
                "name": t('ld.bottleMenuName'),
                "description": t('ld.bottleMenuDesc'),
                "hasMenuSection": data.map((/** @type {BeerSection} */ section) => ({
                    "@type": "MenuSection",
                    "@id": `#section-${section.name.replace(/[^a-zA-Z0-9]/g, '')}`,
                    "name": section.name,
                    "hasMenuItem": section.beers.map(beer => makeMenuItem(beer, 'bottle-'))
                }))
            };
        }
    } else {
        if (data.length > 0) {
            bar.servesCuisine = ["Beer"];
            bar.hasMenu = {
                "@type": "Menu",
                "@id": "#menu",
                "name": t('ld.tapMenuName'),
                "description": t('ld.tapMenuDesc'),
                "hasMenuSection": [{
                    "@type": "MenuSection",
                    "@id": "#draft-beers",
                    "name": t('ld.draftSection'),
                    "description": t('ld.draftSectionDesc'),
                    "hasMenuItem": data.map((/** @type {Beer} */ beer) => makeMenuItem(beer, 'tap'))
                }]
            };
        }
    }

    const webSite = {
        "@context": "https://schema.org",
        "@type": "WebSite",
        "@id": "#website",
        "url": pageUrl,
        "inLanguage": t('meta.lang'),
        "name": t('meta.siteName')
    };

    return [bar, webSite];
};
