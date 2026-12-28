require('dotenv').config();

const express = require('express');
const db = require('./config/db');
const path = require('path');

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));


// 1. Parking Dashboard

app.get('/', (req, res) => {

    db.query(`
        SELECT
            ps.slot_id,
            ps.slot_number,
            ps.status,
            pr.record_id,
            pr.entry_time,
            v.vehicle_number,
            v.owner_name,
            v.vehicle_type
        FROM parking_slots ps
        LEFT JOIN parking_records pr
        ON ps.slot_id = pr.slot_id
        AND pr.exit_time IS NULL
        LEFT JOIN vehicles v
        ON pr.vehicle_id = v.vehicle_id
        ORDER BY ps.slot_id
    `, (err, slots) => {

        if (err) {
            return res.send(err.message);
        }

        res.render('dashboard', { slots });

    });

});


// 2. Vehicle Entry Page

app.get('/entry', (req, res) => {

    res.render('entry');

});


// 3. Vehicle Entry and Slot Allocation

app.post('/entry', (req, res) => {

    const { vehicle_number, owner_name, vehicle_type } = req.body;

    db.query(
        "SELECT slot_id FROM parking_slots WHERE status = 'Available' ORDER BY slot_id LIMIT 1",
        (err, slots) => {

            if (err) {
                return res.send(err.message);
            }

            if (slots.length === 0) {
                return res.send('Parking Full!');
            }

            const slotId = slots[0].slot_id;

            db.query(
                `INSERT INTO vehicles
                (vehicle_number, owner_name, vehicle_type)
                VALUES (?, ?, ?)
                ON DUPLICATE KEY UPDATE
                vehicle_id = LAST_INSERT_ID(vehicle_id),
                owner_name = VALUES(owner_name),
                vehicle_type = VALUES(vehicle_type)`,

                [
                    vehicle_number.trim().toUpperCase(),
                    owner_name,
                    vehicle_type
                ],

                (err, result) => {

                    if (err) {
                        return res.send(err.message);
                    }

                    const vehicleId = result.insertId;

                    db.query(
                        'SELECT record_id FROM parking_records WHERE vehicle_id = ? AND exit_time IS NULL',
                        [vehicleId],
                        (err, records) => {

                            if (err) {
                                return res.send(err.message);
                            }

                            if (records.length > 0) {
                                return res.send('Vehicle Already Parked!');
                            }

                            db.query(
                                'INSERT INTO parking_records (vehicle_id, slot_id, entry_time) VALUES (?, ?, NOW())',
                                [vehicleId, slotId],
                                (err) => {

                                    if (err) {
                                        return res.send(err.message);
                                    }

                                    db.query(
                                        "UPDATE parking_slots SET status = 'Occupied' WHERE slot_id = ?",
                                        [slotId],
                                        (err) => {

                                            if (err) {
                                                return res.send(err.message);
                                            }

                                            res.redirect('/');

                                        }
                                    );

                                }
                            );

                        }
                    );

                }
            );

        }
    );

});


// 4. Vehicle Exit and Parking Charges

app.post('/exit/:recordId', (req, res) => {

    const recordId = req.params.recordId;

    db.query(`
        SELECT
            pr.slot_id,
            pr.entry_time,
            v.vehicle_type,
            TIMESTAMPDIFF(
                SECOND, pr.entry_time, NOW()
            ) AS parking_seconds
        FROM parking_records pr
        JOIN vehicles v
        ON pr.vehicle_id = v.vehicle_id
        WHERE pr.record_id = ?
        AND pr.exit_time IS NULL
    `, [recordId], (err, records) => {

        if (err) {
            return res.send(err.message);
        }

        if (records.length === 0) {
            return res.send('Parking Record Not Found!');
        }

        const record = records[0];

        const slotId = record.slot_id;

        const hours = Math.max(
            1,
            Math.ceil(record.parking_seconds / 3600)
        );

        let rate = 20;

        if (record.vehicle_type.toLowerCase() === 'bike') {
            rate = 10;
        }

        if (record.vehicle_type.toLowerCase() === 'suv') {
            rate = 30;
        }

        const parkingFee = hours * rate;

        db.query(
            `UPDATE parking_records
             SET exit_time = NOW(),
             parking_fee = ?
             WHERE record_id = ?
             AND exit_time IS NULL`,

            [parkingFee, recordId],

            (err, result) => {

                if (err) {
                    return res.send(err.message);
                }

                if (result.affectedRows === 0) {
                    return res.send('Vehicle Already Exited!');
                }

                db.query(
                    "UPDATE parking_slots SET status = 'Available' WHERE slot_id = ?",

                    [slotId],

                    (err) => {

                        if (err) {
                            return res.send(err.message);
                        }

                        res.redirect('/history');

                    }
                );

            }
        );

    });

});


// 5. Parking History

app.get('/history', (req, res) => {

    db.query(`
        SELECT
            pr.record_id,
            v.vehicle_number,
            v.owner_name,
            v.vehicle_type,
            ps.slot_number,
            pr.entry_time,
            pr.exit_time,
            pr.parking_fee
        FROM parking_records pr
        JOIN vehicles v
        ON pr.vehicle_id = v.vehicle_id
        JOIN parking_slots ps
        ON pr.slot_id = ps.slot_id
        ORDER BY pr.record_id DESC
    `, (err, records) => {

        if (err) {
            return res.send(err.message);
        }

        const totalRevenue = records.reduce(
            (total, record) =>
                total + Number(record.parking_fee || 0),
            0
        );

        res.render('history', {
            records,
            totalRevenue
        });

    });

});


// 6. Start Server

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {

    console.log(`Server running at http://localhost:${PORT}`);

});