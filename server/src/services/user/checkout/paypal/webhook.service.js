import {
  getOrderForPaypal,
  updateOrder,
  updateOrderStatus,
} from "../../../../repositories/user/order.repository.js";
import {
  ERRORS,
  ORDER_STATUS,
} from "../../../../utility/constants/constants.js";
import { createMoneyTransaction } from "../../../../repositories/user/transaction.repository.js";
import { buildTransactionPayload } from "./helper/transactionPayload.helper.js";
import mongoose from "mongoose";
import { AppError } from "../../../../utility/helpers.js";
import { STATUS_CODE } from "../../../../utility/constants/statusCode.js";
import { makeTicketSold } from "../../../../repositories/user/event.repository.js";
import { finalizeBookingLocks } from "../../seatLock.service.js";
import { findUserById } from "../../../../repositories/user/user.repository.js";
import { sendEmailConfirmation } from "./helper/ticketEmailConfirmation.js";
import { updateAdminWallet } from "../../../../repositories/admin/updateAdminWallet.js";
import { generateOrderQr } from "../helper/generateQr.helper.js";
import {
  getCoupon,
  updateCoupon,
} from "../../../../repositories/user/coupon.repository.js";
import { updateCouponUsage } from "../../../../repositories/user/couponUsage.repository.js";
import logger from "../../../../config/logger.js";

export const finalizePaypalOrder = async ({
  paypalOrderId,
  capture,
  event = null,
  couponCode = "",
}) => {
  const session = await mongoose.startSession();
  let order = null;
  let alreadyConfirmed = false;

  try {
    await session.withTransaction(async () => {
      order = await getOrderForPaypal(paypalOrderId, session);

      if (!order) {
        throw new AppError(
          STATUS_CODE.NOTFOUND,
          ERRORS.ORDER_NOTFOUND_FOR_PAYPAL_ID.CODE,
          ERRORS.ORDER_NOTFOUND_FOR_PAYPAL_ID.MSG
        );
      }

      // Idempotency guard: if already confirmed by /capture or webhook, skip
      if (order.status === ORDER_STATUS.CONFIRMED) {
        alreadyConfirmed = true;
        return;
      }

      if (
        Number(capture?.amount?.value) !== Number(order.total_amount?.value)
      ) {
        throw new AppError(
          STATUS_CODE.BAD_REQUEST,
          ERRORS.PAYPAL_ORDER_CAPTURE_ERROR.CODE,
          "Captured amount mismatch"
        );
      }

      const appliedCouponCode = couponCode || order.appliedCoupon?.code;
      if (appliedCouponCode) {
        const coupon = await getCoupon(appliedCouponCode, session);
        await updateCoupon(coupon._id, session);
        await updateCouponUsage(coupon._id, order.userId, session);
      }

      const payload = buildTransactionPayload(order, capture, event);
      await createMoneyTransaction(payload, session);
      await updateAdminWallet(payload.net_amount.value, session);

      await updateOrderStatus(order._id, ORDER_STATUS.PAID, session);
      await makeTicketSold(order.eventId, order.seat, session);
      const qrToken = generateOrderQr(order);

      order = await updateOrder(
        order._id,
        {
          status: ORDER_STATUS.CONFIRMED,
          qrData: {
            data: qrToken,
            isUsed: false,
            usedAt: null,
          },
        },
        session
      );
    });

    if (alreadyConfirmed) {
      return order;
    }

    if (order?.lockId) {
      try {
        await finalizeBookingLocks({
          lockIds: [order.lockId],
          userId: order.userId.toString(),
        });
      } catch (lockErr) {
        logger.warn(
          `Lock finalize skipped for order ${order.orderId}: ${lockErr.message}`
        );
      }
    }

    const user = await findUserById(order.userId);
    if (user) {
      sendEmailConfirmation(user, order).catch((err) =>
        logger.error(`PayPal confirmation email failed: ${err.message}`)
      );
    }

    return order;
  } catch (error) {
    if (order && order.status === ORDER_STATUS.PAID) {
      await updateOrderStatus(order._id, ORDER_STATUS.REFUND_REQUIRED);
    }
    logger.error(`PayPal finalization error: ${error.stack || error.message}`);
    throw error;
  } finally {
    session.endSession();
  }
};

export const processPaypalCapture = async (capture, event) => {
  const paypalOrderId = capture?.supplementary_data?.related_ids?.order_id;
  await finalizePaypalOrder({ paypalOrderId, capture, event });
};
