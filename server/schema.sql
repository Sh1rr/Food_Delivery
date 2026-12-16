CREATE TABLE IF NOT EXISTS users (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username varchar(32) NOT NULL UNIQUE,
    password_hash text NOT NULL
);

CREATE TABLE IF NOT EXISTS dishes (
    id integer PRIMARY KEY,
    name text NOT NULL,
    category text NOT NULL,
    portion text NOT NULL,
    description text NOT NULL,
    ingredients text NOT NULL,
    image text NOT NULL,
    alt text NOT NULL,
    price_kopecks integer NOT NULL CHECK (price_kopecks > 0),
    available boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS cart_items (
    user_id integer REFERENCES users(id) ON DELETE CASCADE,
    dish_id integer REFERENCES dishes(id),
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
    PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS orders (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users(id),
    method text NOT NULL CHECK (method IN ('delivery', 'pickup')),
    contact_name varchar(80) NOT NULL,
    phone varchar(24) NOT NULL,
    delivery_address varchar(180),
    subtotal_kopecks integer NOT NULL CHECK (subtotal_kopecks > 0),
    shipping_kopecks integer NOT NULL CHECK (shipping_kopecks >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((method = 'delivery' AND delivery_address IS NOT NULL)
        OR (method = 'pickup' AND delivery_address IS NULL))
);
CREATE INDEX IF NOT EXISTS orders_user_id_idx ON orders (user_id, id DESC);

CREATE TABLE IF NOT EXISTS order_items (
    order_id integer REFERENCES orders(id) ON DELETE CASCADE,
    dish_id integer REFERENCES dishes(id),
    dish_name text NOT NULL,
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
    unit_price_kopecks integer NOT NULL CHECK (unit_price_kopecks > 0),
    PRIMARY KEY (order_id, dish_id)
);
